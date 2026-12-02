<?php
/**
 * Structured data and SEO tags for our posts (D4). The app builds the
 * content (_seoa_schema: faq, author, standalone); we only place it:
 * - Yoast: FAQ as Question nodes + WebPage @type [WebPage, FAQPage];
 *   author details merged into the Article's author Person;
 * - Rank Math: FAQ appended to $data['faqs'] (Rank Math merges it into
 *   WebPage at priority 99); author details merged into its author Person;
 * - neither: the standalone graph, plus title and meta description.
 * Stored data stays after cancellation (keep mode, D5).
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Schema {

	public static function init() {
		add_filter( 'wpseo_schema_graph', array( __CLASS__, 'yoast_graph' ), 20, 2 );
		add_filter( 'rank_math/json_ld', array( __CLASS__, 'rank_math' ), 50, 2 );
		add_action( 'wp_head', array( __CLASS__, 'standalone' ), 20 );
		add_filter( 'pre_get_document_title', array( __CLASS__, 'document_title' ), 20 );
	}

	/** Decoded _seoa_schema of the current singular post, or null. */
	private static function data( $post = null ) {
		$post = $post ? $post : ( is_singular( 'post' ) ? get_queried_object() : null );
		if ( ! $post instanceof WP_Post ) {
			return null;
		}
		$raw = get_post_meta( $post->ID, SEOA_Posts::META_SCHEMA, true );
		if ( ! $raw ) {
			return null;
		}
		$data = json_decode( $raw, true );
		return is_array( $data ) ? self::fill_tokens( $data, $post ) : null;
	}

	/** Replace {{tokens}} with values only WordPress knows; drop values left empty. */
	public static function fill_tokens( $data, $post ) {
		$image = get_the_post_thumbnail_url( $post, 'full' );
		$map   = array(
			'{{permalink}}'          => get_permalink( $post ),
			'{{home_url}}'           => home_url( '/' ),
			'{{site_name}}'          => get_bloginfo( 'name' ),
			'{{date_published}}'     => get_the_date( 'c', $post ),
			'{{date_modified}}'      => get_the_modified_date( 'c', $post ),
			'{{featured_image_url}}' => $image ? $image : '',
			'{{author_url}}'         => get_author_posts_url( (int) $post->post_author ),
		);
		$walk  = static function ( $value ) use ( &$walk, $map ) {
			if ( is_array( $value ) ) {
				$out = array();
				foreach ( $value as $k => $v ) {
					$v = $walk( $v );
					if ( '' === $v || array() === $v ) {
						continue;
					}
					$out[ $k ] = $v;
				}
				return $out;
			}
			return is_string( $value ) ? strtr( $value, $map ) : $value;
		};
		return $walk( $data );
	}

	private static function question_nodes( $faq, $base ) {
		$nodes = array();
		foreach ( array_values( (array) $faq ) as $i => $f ) {
			if ( empty( $f['question'] ) || empty( $f['answer'] ) ) {
				continue;
			}
			$id      = $base . '#seoa-faq-' . ( $i + 1 );
			$nodes[] = array(
				'@type'          => 'Question',
				'@id'            => $id,
				'url'            => $id,
				'name'           => wp_strip_all_tags( $f['question'] ),
				'answerCount'    => 1,
				'acceptedAnswer' => array(
					'@type' => 'Answer',
					'text'  => wp_kses_post( $f['answer'] ),
				),
			);
		}
		return $nodes;
	}

	/** Merge only keys the Person doesn't have yet (the SEO plugin's data wins). */
	private static function merge_person( $person, $details ) {
		foreach ( (array) $details as $k => $v ) {
			if ( ! isset( $person[ $k ] ) ) {
				$person[ $k ] = $v;
			}
		}
		return $person;
	}

	private static function has_type( $node, $type ) {
		if ( ! isset( $node['@type'] ) ) {
			return false;
		}
		return is_array( $node['@type'] ) ? in_array( $type, $node['@type'], true ) : $type === $node['@type'];
	}

	/** Yoast: wpseo_schema_graph( $graph, $context ). */
	public static function yoast_graph( $graph, $context ) {
		$data = self::data();
		if ( ! $data || ! is_array( $graph ) ) {
			return $graph;
		}
		$canonical = isset( $context->canonical ) && $context->canonical ? $context->canonical : get_permalink( get_queried_object() );
		$questions = self::question_nodes( isset( $data['faq'] ) ? $data['faq'] : array(), $canonical );
		$author_id = null;
		foreach ( $graph as $node ) {
			if ( self::has_type( $node, 'Article' ) && isset( $node['author']['@id'] ) ) {
				$author_id = $node['author']['@id'];
			}
		}
		foreach ( $graph as $i => $node ) {
			if ( $questions && self::has_type( $node, 'WebPage' ) ) {
				$types                = is_array( $node['@type'] ) ? $node['@type'] : array( $node['@type'] );
				$graph[ $i ]['@type'] = array_values( array_unique( array_merge( $types, array( 'FAQPage' ) ) ) );
				$main                 = isset( $node['mainEntity'] ) && is_array( $node['mainEntity'] ) ? $node['mainEntity'] : array();
				foreach ( $questions as $q ) {
					$main[] = array( '@id' => $q['@id'] );
				}
				$graph[ $i ]['mainEntity'] = $main;
			}
			if ( ! empty( $data['author'] ) && $author_id && isset( $node['@id'] ) && $node['@id'] === $author_id ) {
				$graph[ $i ] = self::merge_person( $node, $data['author'] );
			}
		}
		return array_merge( $graph, $questions );
	}

	/** Rank Math: rank_math/json_ld( $data, $jsonld ), before its FAQ merge at 99. */
	public static function rank_math( $entities, $jsonld ) {
		$data = self::data();
		if ( ! $data || ! is_array( $entities ) ) {
			return $entities;
		}
		$questions = self::question_nodes( isset( $data['faq'] ) ? $data['faq'] : array(), get_permalink( get_queried_object() ) );
		if ( $questions ) {
			if ( ! isset( $entities['faqs'] ) || ! is_array( $entities['faqs'] ) ) {
				$entities['faqs'] = array(
					'@type'      => 'FAQPage',
					'mainEntity' => array(),
				);
			}
			foreach ( $questions as $q ) {
				unset( $q['@id'], $q['url'], $q['answerCount'] );
				$entities['faqs']['mainEntity'][] = $q;
			}
		}
		if ( ! empty( $data['author'] ) && isset( $entities['ProfilePage'] ) && self::has_type( $entities['ProfilePage'], 'Person' ) ) {
			$entities['ProfilePage'] = self::merge_person( $entities['ProfilePage'], $data['author'] );
		}
		return $entities;
	}

	private static function no_seo_plugin() {
		return 'none' === SEOA_Settings::seo_plugin();
	}

	/** Neither Yoast nor Rank Math: print our own JSON-LD and meta description. */
	public static function standalone() {
		if ( ! self::no_seo_plugin() || ! is_singular( 'post' ) ) {
			return;
		}
		$post = get_queried_object();
		$data = self::data( $post );
		if ( $data && ! empty( $data['standalone'] ) ) {
			echo "\n<script type=\"application/ld+json\" class=\"seoa-schema\">" . wp_json_encode( $data['standalone'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG ) . "</script>\n";
		}
		if ( SEOA_Settings::other_seo_plugin_active() ) {
			return;
		}
		$seo = json_decode( (string) get_post_meta( $post->ID, SEOA_Posts::META_SEO, true ), true );
		if ( is_array( $seo ) && ! empty( $seo['description'] ) ) {
			echo '<meta name="description" content="' . esc_attr( $seo['description'] ) . "\" />\n";
		}
	}

	public static function document_title( $title ) {
		if ( ! self::no_seo_plugin() || SEOA_Settings::other_seo_plugin_active() || ! is_singular( 'post' ) ) {
			return $title;
		}
		$seo = json_decode( (string) get_post_meta( get_queried_object_id(), SEOA_Posts::META_SEO, true ), true );
		return is_array( $seo ) && ! empty( $seo['title'] ) ? $seo['title'] : $title;
	}
}
