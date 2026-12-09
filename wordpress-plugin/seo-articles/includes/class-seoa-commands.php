<?php
/**
 * Runs one command from the app. Each returns
 * [ 'ok' => true, 'result' => [...] ] or
 * [ 'ok' => false, 'error' => [ 'code', 'message', 'retryable' ] ].
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Commands {
	const STATUSES = array( 'publish', 'draft', 'future', 'pending', 'private' );

	public static function run( $cmd ) {
		$kind    = isset( $cmd['kind'] ) ? $cmd['kind'] : '';
		$payload = isset( $cmd['payload'] ) && is_array( $cmd['payload'] ) ? $cmd['payload'] : array();
		$expect  = isset( $cmd['expected'] ) && is_array( $cmd['expected'] ) ? $cmd['expected'] : null;
		$cmd_id  = isset( $cmd['id'] ) && is_string( $cmd['id'] ) && preg_match( '/^[0-9a-f-]{36}$/', $cmd['id'] ) ? $cmd['id'] : '';
		try {
			switch ( $kind ) {
				case 'upsert_post':
					return self::upsert_post( $payload, $expect, $cmd_id );
				case 'unpublish_post':
					return self::unpublish_post( $payload, $expect, $cmd_id );
				case 'upsert_author':
					return self::upsert_author( $payload );
				case 'upsert_category':
					return self::upsert_category( $payload );
				case 'delete_category':
					return self::delete_category( $payload );
				case 'adopt_post':
					return self::adopt_post( $payload );
				case 'set_site_verification':
					$r = SEOA_Verification::set( $payload );
					return is_wp_error( $r ) ? self::fail( $r->get_error_code(), $r->get_error_message(), false ) : self::ok( $r );
				case 'sync_request':
					$r = SEOA_Sync::run();
					return is_wp_error( $r ) ? self::fail( $r->get_error_code(), $r->get_error_message(), true ) : self::ok( array( 'synced' => $r ) );
				default:
					return self::fail( 'unknown_kind', $kind, false );
			}
		} catch ( Throwable $e ) {
			SEOA_Posts::$writing = false;
			return self::fail( 'exception', $e->getMessage(), true );
		}
	}

	private static function ok( $result ) {
		return array(
			'ok'     => true,
			'result' => $result,
		);
	}

	private static function fail( $code, $message, $retryable ) {
		return array(
			'ok'    => false,
			'error' => array(
				'code'      => (string) $code,
				'message'   => substr( (string) $message, 0, 1000 ),
				'retryable' => (bool) $retryable,
			),
		);
	}

	private static function valid_ref( $ref ) {
		return is_string( $ref ) && 1 === preg_match( '/^(test:)?[0-9a-f-]{36}$/', $ref );
	}

	/**
	 * D23: refuse to overwrite a post a person changed in WordPress since our
	 * last push. The change is reported to the app instead.
	 */
	private static function changed_in_wp( $post, $expect ) {
		if ( ! $post || ! $expect || empty( $expect['content_hash'] ) ) {
			return false;
		}
		if ( SEOA_Posts::content_hash( $post ) === $expect['content_hash'] ) {
			return false;
		}
		// Make sure the app hears about it even if the edit hook missed it.
		update_post_meta( $post->ID, SEOA_Posts::META_LAST_HASH, '' );
		SEOA_Posts::after_save_forced( $post );
		return true;
	}

	/**
	 * M2 review #4: the same command came back (its ack was lost and the lease
	 * expired) and the post is still as that command left it. Return the
	 * result it got, so the app gets its ack, instead of refusing our own
	 * push as a WordPress edit (`expected` still holds the hash from before).
	 *
	 * @return array|null the stored result, or null to run the command
	 */
	private static function repeated( $post, $cmd_id ) {
		if ( ! $post || '' === $cmd_id || get_post_meta( $post->ID, SEOA_Posts::META_CMD_ID, true ) !== $cmd_id ) {
			return null;
		}
		if ( get_post_meta( $post->ID, SEOA_Posts::META_CMD_HASH, true ) !== SEOA_Posts::content_hash( $post ) ) {
			return null; // edited in WordPress since: changed_in_wp decides
		}
		$result = json_decode( (string) get_post_meta( $post->ID, SEOA_Posts::META_CMD_RESULT, true ), true );
		return is_array( $result ) ? $result : null;
	}

	/** After a successful write: which command left the post in which state. */
	private static function remember( $post_id, $cmd_id, $result ) {
		if ( '' === $cmd_id ) {
			return;
		}
		update_post_meta( $post_id, SEOA_Posts::META_CMD_ID, $cmd_id );
		update_post_meta( $post_id, SEOA_Posts::META_CMD_HASH, $result['content_hash'] );
		// update_post_meta() unslashes its value; keep the JSON's backslashes.
		update_post_meta( $post_id, SEOA_Posts::META_CMD_RESULT, wp_slash( (string) wp_json_encode( $result ) ) );
	}

	private static function upsert_post( $p, $expect, $cmd_id = '' ) {
		if ( ! self::valid_ref( isset( $p['ref'] ) ? $p['ref'] : null ) || empty( $p['post'] ) || ! is_array( $p['post'] ) ) {
			return self::fail( 'bad_payload', 'ref or post missing', false );
		}
		$ref      = $p['ref'];
		$in       = $p['post'];
		$existing = SEOA_Posts::find_by_ref( $ref );
		$again    = self::repeated( $existing, $cmd_id );
		if ( $again ) {
			return self::ok( $again );
		}
		if ( self::changed_in_wp( $existing, $expect ) ) {
			return self::fail( 'changed_in_wp', 'The post was edited in WordPress; the change was reported.', false );
		}

		// Image first: a failed download must not leave a half-updated post.
		$attachment_id = 0;
		$media_result  = null;
		if ( ! empty( $p['featured_image'] ) && is_array( $p['featured_image'] ) ) {
			$attachment_id = self::ensure_media( $p['featured_image'] );
			if ( is_wp_error( $attachment_id ) ) {
				$data = $attachment_id->get_error_data();
				return self::fail( $attachment_id->get_error_code(), $attachment_id->get_error_message(), ! empty( $data['retryable'] ) );
			}
			$media_result = array(
				'media_id'    => $p['featured_image']['media_id'],
				'wp_media_id' => (int) $attachment_id,
				'url'         => (string) wp_get_attachment_url( $attachment_id ),
			);
		}

		$terms   = array();
		$cat_ids = array();
		$tag_ids = array();
		$t       = isset( $p['terms'] ) && is_array( $p['terms'] ) ? $p['terms'] : array();
		if ( ! empty( $t['category'] ) && is_array( $t['category'] ) ) {
			$id = self::resolve_term( $t['category'], 'category', $terms );
			if ( $id ) {
				$cat_ids[] = $id;
			}
		}
		if ( ! empty( $t['tags'] ) && is_array( $t['tags'] ) ) {
			foreach ( array_slice( $t['tags'], 0, 20 ) as $spec ) {
				$id = is_array( $spec ) ? self::resolve_term( $spec, 'post_tag', $terms ) : 0;
				if ( $id ) {
					$tag_ids[] = $id;
				}
			}
		}

		$status = isset( $in['status'] ) && in_array( $in['status'], self::STATUSES, true ) ? $in['status'] : 'draft';
		$author = isset( $in['author'] ) ? (int) $in['author'] : 0;
		if ( ! $author || ! get_userdata( $author ) ) {
			$author = $existing ? (int) $existing->post_author : self::fallback_author();
		}

		$seo  = isset( $p['seo'] ) && is_array( $p['seo'] ) ? $p['seo'] : array();
		$meta = array(
			SEOA_Posts::META_REF    => $ref,
			SEOA_Posts::META_SEO    => wp_json_encode( $seo ),
			SEOA_Posts::META_SCHEMA => isset( $p['schema'] ) ? wp_json_encode( $p['schema'] ) : '',
		);
		$meta = array_merge( $meta, self::seo_meta( $seo ) );

		$arr = array(
			'post_type'    => 'post',
			'post_title'   => isset( $in['title'] ) ? (string) $in['title'] : '',
			'post_content' => isset( $in['content'] ) ? (string) $in['content'] : '',
			'post_excerpt' => isset( $in['excerpt'] ) ? (string) $in['excerpt'] : '',
			'post_status'  => $status,
			'post_author'  => $author,
			'meta_input'   => $meta,
		);
		if ( ! empty( $in['slug'] ) ) {
			$arr['post_name'] = sanitize_title( $in['slug'] );
		}
		if ( ! empty( $in['date_gmt'] ) && preg_match( '/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $in['date_gmt'] ) ) {
			$arr['post_date_gmt'] = $in['date_gmt'];
			$arr['post_date']     = get_date_from_gmt( $in['date_gmt'] );
			$arr['edit_date']     = true;
		}
		if ( $existing ) {
			$arr['ID'] = $existing->ID;
			if ( 'trash' === $existing->post_status ) {
				wp_untrash_post( $existing->ID );
			}
		}

		SEOA_Posts::$writing = true;
		$post_id             = wp_insert_post( wp_slash( $arr ), true );
		if ( ! is_wp_error( $post_id ) ) {
			wp_set_object_terms( $post_id, $cat_ids, 'category' );
			wp_set_object_terms( $post_id, $tag_ids, 'post_tag' );
			if ( $attachment_id ) {
				set_post_thumbnail( $post_id, $attachment_id );
				wp_update_post(
					array(
						'ID'          => $attachment_id,
						'post_parent' => $post_id,
					)
				);
			} elseif ( array_key_exists( 'featured_image', $p ) && null === $p['featured_image'] ) {
				delete_post_thumbnail( $post_id );
			}
		}
		SEOA_Posts::$writing = false;
		if ( is_wp_error( $post_id ) ) {
			return self::fail( 'insert_failed', $post_id->get_error_message(), false );
		}

		$used = array();
		foreach ( array_merge( $cat_ids, $tag_ids ) as $term_id ) {
			$term = get_term( $term_id );
			if ( $term && ! is_wp_error( $term ) ) {
				$used[] = array(
					'taxonomy' => $term->taxonomy,
					'id'       => (int) $term->term_id,
					'name'     => html_entity_decode( $term->name, ENT_QUOTES, 'UTF-8' ),
					'slug'     => $term->slug,
					'parent'   => (int) $term->parent,
				);
			}
		}
		$result = self::post_result(
			$post_id,
			array(
				'terms'          => $used,
				'created_terms'  => $terms,
				'featured_media' => $media_result,
			)
		);
		self::remember( $post_id, $cmd_id, $result );
		return self::ok( $result );
	}

	private static function unpublish_post( $p, $expect, $cmd_id = '' ) {
		if ( ! self::valid_ref( isset( $p['ref'] ) ? $p['ref'] : null ) ) {
			return self::fail( 'bad_payload', 'ref missing', false );
		}
		$post = SEOA_Posts::find_by_ref( $p['ref'] );
		if ( ! $post ) {
			return self::ok( array( 'status' => 'missing' ) );
		}
		$again = self::repeated( $post, $cmd_id );
		if ( $again ) {
			return self::ok( $again );
		}
		if ( self::changed_in_wp( $post, $expect ) ) {
			return self::fail( 'changed_in_wp', 'The post was edited in WordPress; the change was reported.', false );
		}
		if ( 'draft' !== $post->post_status ) {
			SEOA_Posts::$writing = true;
			$r                   = wp_update_post(
				array(
					'ID'          => $post->ID,
					'post_status' => 'draft',
				),
				true
			);
			SEOA_Posts::$writing = false;
			if ( is_wp_error( $r ) ) {
				return self::fail( 'update_failed', $r->get_error_message(), false );
			}
		}
		$result = self::post_result( $post->ID );
		self::remember( $post->ID, $cmd_id, $result );
		return self::ok( $result );
	}

	private static function post_result( $post_id, $extra = array() ) {
		clean_post_cache( $post_id );
		$post = get_post( $post_id );
		$hash = SEOA_Posts::content_hash( $post );
		update_post_meta( $post_id, SEOA_Posts::META_LAST_HASH, $hash );
		return array_merge(
			array(
				'wp_post_id'   => (int) $post->ID,
				'status'       => $post->post_status,
				'title'        => $post->post_title,
				'permalink'    => get_permalink( $post ),
				'slug'         => $post->post_name,
				'modified_gmt' => $post->post_modified_gmt,
				'content_hash' => $hash,
			),
			$extra
		);
	}

	/**
	 * SEO fields for whichever SEO plugin is active (keys:
	 * docs/wordpress-api-notes.md). Only the fields the app sent: a post
	 * taken over from WordPress keeps its own focus keyword (0.1.7).
	 */
	private static function seo_meta( $seo ) {
		switch ( SEOA_Settings::seo_plugin() ) {
			case 'yoast':
				$keys = array(
					'title'         => '_yoast_wpseo_title',
					'description'   => '_yoast_wpseo_metadesc',
					'focus_keyword' => '_yoast_wpseo_focuskw',
				);
				break;
			case 'rank_math':
				$keys = array(
					'title'         => 'rank_math_title',
					'description'   => 'rank_math_description',
					'focus_keyword' => 'rank_math_focus_keyword',
				);
				break;
			default:
				return array(); // printed by SEOA_Schema from _seoa_seo
		}
		$out = array();
		foreach ( $keys as $field => $meta_key ) {
			if ( isset( $seo[ $field ] ) ) {
				$out[ $meta_key ] = sanitize_text_field( $seo[ $field ] );
			}
		}
		return $out;
	}

	/**
	 * Take over a post written outside the app (D158): mark it with the
	 * app's ref, so pushes update it and WordPress edits are reported, and
	 * answer with the whole post. A post already marked with another ref is
	 * refused.
	 */
	private static function adopt_post( $p ) {
		$ref = isset( $p['ref'] ) ? $p['ref'] : null;
		$id  = isset( $p['wp_post_id'] ) ? (int) $p['wp_post_id'] : 0;
		if ( ! self::valid_ref( $ref ) || $id <= 0 ) {
			return self::fail( 'bad_payload', 'ref or wp_post_id missing', false );
		}
		$post = get_post( $id );
		if ( ! $post || 'post' !== $post->post_type || 'trash' === $post->post_status ) {
			return self::fail( 'not_found', 'No such post', false );
		}
		$current = (string) get_post_meta( $post->ID, SEOA_Posts::META_REF, true );
		if ( '' !== $current && $current !== $ref ) {
			return self::fail( 'has_ref', $current, false );
		}
		update_post_meta( $post->ID, SEOA_Posts::META_REF, $ref );
		update_post_meta( $post->ID, SEOA_Posts::META_LAST_HASH, SEOA_Posts::content_hash( $post ) );
		$snap              = SEOA_Posts::snapshot( $post );
		$snap['date_gmt']  = $post->post_date_gmt;
		$snap['adopted']   = true;
		return self::ok( $snap );
	}

	private static function resolve_term( $spec, $taxonomy, &$created ) {
		if ( ! empty( $spec['id'] ) ) {
			$term = get_term( (int) $spec['id'], $taxonomy );
			if ( $term && ! is_wp_error( $term ) ) {
				return (int) $term->term_id;
			}
		}
		if ( empty( $spec['name'] ) ) {
			return 0;
		}
		$name = sanitize_text_field( $spec['name'] );
		$slug = sanitize_title( ! empty( $spec['slug'] ) ? $spec['slug'] : $name );
		$term = get_term_by( 'slug', $slug, $taxonomy );
		if ( ! $term ) {
			$term = get_term_by( 'name', $name, $taxonomy );
		}
		if ( $term ) {
			return (int) $term->term_id;
		}
		$r = wp_insert_term( $name, $taxonomy, array( 'slug' => $slug ) );
		if ( is_wp_error( $r ) ) {
			return 'term_exists' === $r->get_error_code() ? (int) $r->get_error_data() : 0;
		}
		$created[] = array(
			'taxonomy' => $taxonomy,
			'id'       => (int) $r['term_id'],
			'name'     => $name,
			'slug'     => $slug,
			'parent'   => 0,
		);
		return (int) $r['term_id'];
	}

	const CATEGORY_REF_META = '_seoa_ref';

	/**
	 * Create or change a category from the app's "Kategorie" screen (D142):
	 * name, slug, description and parent, one level of nesting only. A
	 * repeated create (lost ack) finds the term it made by its ref and
	 * answers again. Every answer lists all categories, so the app's copy
	 * (post counts, children moved by WordPress) is current at once.
	 */
	private static function upsert_category( $p ) {
		$ref = isset( $p['ref'] ) ? $p['ref'] : '';
		if ( ! is_string( $ref ) || 1 !== preg_match( '/^[0-9a-f-]{36}$/', $ref ) ) {
			return self::fail( 'bad_ref', 'invalid ref', false );
		}
		$name = isset( $p['name'] ) && is_string( $p['name'] ) ? trim( sanitize_text_field( $p['name'] ) ) : '';
		if ( '' === $name || strlen( $name ) > 200 ) {
			return self::fail( 'bad_name', 'invalid name', false );
		}
		$slug   = isset( $p['slug'] ) && is_string( $p['slug'] ) ? sanitize_title( $p['slug'] ) : '';
		$desc   = isset( $p['description'] ) && is_string( $p['description'] ) ? sanitize_textarea_field( $p['description'] ) : '';
		$parent = isset( $p['parent'] ) ? (int) $p['parent'] : 0;

		$term_id = isset( $p['wp_term_id'] ) ? (int) $p['wp_term_id'] : 0;
		if ( ! $term_id ) {
			$term_id = self::category_by_ref( $ref );
		}
		if ( $term_id ) {
			$term = get_term( $term_id, 'category' );
			if ( ! $term || is_wp_error( $term ) ) {
				return self::fail( 'not_found', 'category not found', false );
			}
		}

		if ( $parent ) {
			$up = get_term( $parent, 'category' );
			if ( ! $up || is_wp_error( $up ) ) {
				return self::fail( 'bad_parent', 'parent not found', false );
			}
			if ( $parent === $term_id || 0 !== (int) $up->parent ) {
				return self::fail( 'bad_parent', 'only one level of nesting', false );
			}
			if ( $term_id && self::has_children( $term_id ) ) {
				return self::fail( 'has_children', 'a category with subcategories stays top level', false );
			}
		}

		$args = array(
			'description' => $desc,
			'parent'      => $parent,
		);
		if ( '' !== $slug ) {
			$args['slug'] = $slug;
		}
		if ( $term_id ) {
			$args['name'] = $name;
			// wp_update_term() and wp_insert_term() unslash their input.
			$r = wp_update_term( $term_id, 'category', wp_slash( $args ) );
		} else {
			$r = wp_insert_term( wp_slash( $name ), 'category', wp_slash( $args ) );
		}
		if ( is_wp_error( $r ) ) {
			return self::fail( $r->get_error_code(), $r->get_error_message(), false );
		}
		$term_id = (int) $r['term_id'];
		if ( empty( $p['wp_term_id'] ) ) {
			update_term_meta( $term_id, self::CATEGORY_REF_META, $ref );
		}
		return self::ok(
			array(
				'term'       => self::category_item( get_term( $term_id, 'category' ) ),
				'categories' => self::all_categories(),
			)
		);
	}

	/**
	 * Delete a category (D142). WordPress moves posts left without a category
	 * to the default one and lifts subcategories to the deleted one's parent.
	 * The default category is refused. Already gone counts as done.
	 */
	private static function delete_category( $p ) {
		$term_id = isset( $p['wp_term_id'] ) ? (int) $p['wp_term_id'] : 0;
		if ( $term_id <= 0 ) {
			return self::fail( 'bad_payload', 'wp_term_id missing', false );
		}
		if ( (int) get_option( 'default_category' ) === $term_id ) {
			return self::fail( 'default_category', 'the default category cannot be deleted', false );
		}
		$term = get_term( $term_id, 'category' );
		if ( $term && ! is_wp_error( $term ) ) {
			$r = wp_delete_term( $term_id, 'category' );
			if ( is_wp_error( $r ) ) {
				return self::fail( $r->get_error_code(), $r->get_error_message(), false );
			}
			if ( 0 === $r ) {
				return self::fail( 'default_category', 'the default category cannot be deleted', false );
			}
		}
		return self::ok(
			array(
				'deleted'    => $term_id,
				'categories' => self::all_categories(),
			)
		);
	}

	private static function category_by_ref( $ref ) {
		$found = get_terms(
			array(
				'taxonomy'   => 'category',
				'hide_empty' => false,
				'number'     => 1,
				'fields'     => 'ids',
				'meta_key'   => self::CATEGORY_REF_META,
				'meta_value' => $ref,
			)
		);
		return is_array( $found ) && $found ? (int) $found[0] : 0;
	}

	private static function has_children( $term_id ) {
		$kids = get_terms(
			array(
				'taxonomy'   => 'category',
				'hide_empty' => false,
				'parent'     => (int) $term_id,
				'number'     => 1,
				'fields'     => 'ids',
			)
		);
		return is_array( $kids ) && ! empty( $kids );
	}

	/** A category as the app stores it (same shape as the sync's terms). */
	public static function category_item( $t ) {
		if ( ! $t || is_wp_error( $t ) ) {
			return null;
		}
		return array(
			'taxonomy'    => 'category',
			'id'          => (int) $t->term_id,
			'name'        => html_entity_decode( $t->name, ENT_QUOTES, 'UTF-8' ),
			'slug'        => $t->slug,
			'parent'      => (int) $t->parent,
			'count'       => (int) $t->count,
			'description' => html_entity_decode( (string) $t->description, ENT_QUOTES, 'UTF-8' ),
			'default'     => (int) get_option( 'default_category' ) === (int) $t->term_id,
		);
	}

	private static function all_categories() {
		$terms = get_terms(
			array(
				'taxonomy'   => 'category',
				'hide_empty' => false,
				'number'     => 2000,
				'orderby'    => 'term_id',
			)
		);
		if ( is_wp_error( $terms ) ) {
			return array();
		}
		return array_values( array_filter( array_map( array( __CLASS__, 'category_item' ), $terms ) ) );
	}

	/**
	 * Create an author account, or update an existing user's bio (D47).
	 * Hard limits whatever the app sends: new users always get the Author
	 * role; existing users only get their Biographical Info changed (never
	 * role, e-mail, password or name). No e-mail is sent. A repeated command
	 * (lost ack) finds the user it created by its ref and answers again.
	 */
	private static function upsert_author( $p ) {
		$ref = isset( $p['ref'] ) ? $p['ref'] : '';
		if ( ! is_string( $ref ) || 1 !== preg_match( '/^[0-9a-f-]{36}$/', $ref ) ) {
			return self::fail( 'bad_ref', 'invalid ref', false );
		}
		$has_bio = array_key_exists( 'bio', $p ) && ( is_string( $p['bio'] ) || null === $p['bio'] );
		$bio     = $has_bio ? sanitize_textarea_field( (string) $p['bio'] ) : null;

		$user_id = isset( $p['wp_user_id'] ) ? (int) $p['wp_user_id'] : 0;
		if ( ! $user_id ) {
			$found   = get_users(
				array(
					'meta_key'   => '_seoa_author_ref',
					'meta_value' => $ref,
					'number'     => 1,
					'fields'     => 'ID',
				)
			);
			$user_id = $found ? (int) $found[0] : 0;
		}

		if ( $user_id ) {
			$user = get_userdata( $user_id );
			if ( ! $user ) {
				return self::fail( 'no_user', 'user not found', false );
			}
			if ( ! user_can( $user, 'edit_posts' ) ) {
				return self::fail( 'not_an_author', 'user cannot write posts', false );
			}
			if ( $has_bio ) {
				update_user_meta( $user_id, 'description', $bio );
			}
			return self::ok( self::author_result( $user_id ) );
		}

		$name = isset( $p['display_name'] ) && is_string( $p['display_name'] ) ? trim( sanitize_text_field( $p['display_name'] ) ) : '';
		if ( '' === $name || strlen( $name ) > 120 ) {
			return self::fail( 'bad_name', 'invalid display name', false );
		}
		$email = isset( $p['email'] ) && is_string( $p['email'] ) ? sanitize_email( $p['email'] ) : '';
		if ( '' !== $email && ! is_email( $email ) ) {
			return self::fail( 'bad_email', 'invalid e-mail', false );
		}
		if ( '' !== $email && email_exists( $email ) ) {
			return self::fail( 'email_exists', 'a user with this e-mail exists', false );
		}

		$base  = sanitize_user( strtolower( remove_accents( str_replace( ' ', '.', $name ) ) ), true );
		$base  = $base ? substr( $base, 0, 50 ) : 'autor';
		$login = $base;
		for ( $i = 2; username_exists( $login ); $i++ ) {
			$login = $base . $i;
		}
		if ( '' === $email ) {
			// Reserved TLD (RFC 2606): a valid address that can never receive mail.
			$email = $login . '-' . substr( md5( $ref ), 0, 6 ) . '@autor.invalid';
		}
		$parts   = preg_split( '/\s+/', $name, 2 );
		$user_id = wp_insert_user(
			array(
				'user_login'   => $login,
				'user_pass'    => wp_generate_password( 32, true, true ),
				'user_email'   => $email,
				'display_name' => $name,
				'nickname'     => $name,
				'first_name'   => $parts[0],
				'last_name'    => isset( $parts[1] ) ? $parts[1] : '',
				'description'  => (string) $bio,
				'role'         => 'author',
			)
		);
		if ( is_wp_error( $user_id ) ) {
			return self::fail( $user_id->get_error_code(), $user_id->get_error_message(), false );
		}
		update_user_meta( $user_id, '_seoa_author_ref', $ref );
		return self::ok( self::author_result( $user_id ) );
	}

	private static function author_result( $user_id ) {
		$u = get_userdata( $user_id );
		return array(
			'wp_user_id'   => (int) $user_id,
			'display_name' => $u->display_name,
			'roles'        => array_values( (array) $u->roles ),
			'bio'          => (string) get_user_meta( $user_id, 'description', true ),
			'profile_url'  => get_author_posts_url( $user_id ),
		);
	}

	private static function fallback_author() {
		$admins = get_users(
			array(
				'role'    => 'administrator',
				'orderby' => 'ID',
				'number'  => 1,
				'fields'  => 'ID',
			)
		);
		return $admins ? (int) $admins[0] : 0;
	}

	/**
	 * The attachment for an app image: reuse it, or download it (signed),
	 * check its sha256 and sideload it into the media library. A reused
	 * attachment gets the app's alt text when the app says it changed
	 * (`update_alt`, since 0.1.3), so an alt text edited in the media
	 * library stays until the customer changes it in the app.
	 *
	 * @return int|WP_Error
	 */
	private static function ensure_media( $fi ) {
		$media_id = isset( $fi['media_id'] ) ? $fi['media_id'] : '';
		if ( ! preg_match( '/^[0-9a-f-]{36}$/', $media_id ) || empty( $fi['sha256'] ) ) {
			return new WP_Error( 'bad_payload', 'featured_image incomplete', array( 'retryable' => false ) );
		}
		$found = get_posts(
			array(
				'post_type'        => 'attachment',
				'post_status'      => 'inherit',
				'meta_key'         => SEOA_Posts::META_MEDIA_ID,
				'meta_value'       => $media_id,
				'fields'           => 'ids',
				'posts_per_page'   => 1,
				'suppress_filters' => true,
			)
		);
		if ( $found ) {
			$att = (int) $found[0];
			if ( ! empty( $fi['update_alt'] ) && isset( $fi['alt'] ) && is_string( $fi['alt'] ) ) {
				$alt = sanitize_text_field( $fi['alt'] );
				if ( get_post_meta( $att, '_wp_attachment_image_alt', true ) !== $alt ) {
					update_post_meta( $att, '_wp_attachment_image_alt', $alt );
				}
			}
			return $att;
		}
		require_once ABSPATH . 'wp-admin/includes/media.php';
		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';

		$tmp = wp_tempnam( 'seoa-media' );
		$r   = SEOA_Client::post( 'media', array( 'media_id' => $media_id ), array( 'file' => $tmp, 'timeout' => 60 ) );
		if ( is_wp_error( $r ) ) {
			wp_delete_file( $tmp );
			return new WP_Error( 'media_download', $r->get_error_message(), array( 'retryable' => true ) );
		}
		if ( ! hash_equals( (string) $fi['sha256'], (string) hash_file( 'sha256', $tmp ) ) ) {
			wp_delete_file( $tmp );
			return new WP_Error( 'media_checksum', 'sha256 mismatch', array( 'retryable' => true ) );
		}
		$name = sanitize_file_name( isset( $fi['file_name'] ) ? $fi['file_name'] : 'image.webp' );
		if ( '.webp' !== strtolower( substr( $name, -5 ) ) ) {
			$name .= '.webp';
		}
		$title = isset( $fi['title'] ) ? sanitize_text_field( $fi['title'] ) : null;
		$att   = media_handle_sideload(
			array(
				'name'     => $name,
				'tmp_name' => $tmp,
			),
			0,
			$title
		);
		if ( is_wp_error( $att ) ) {
			wp_delete_file( $tmp );
			return new WP_Error( 'media_sideload', $att->get_error_message(), array( 'retryable' => false ) );
		}
		if ( ! empty( $fi['alt'] ) ) {
			update_post_meta( $att, '_wp_attachment_image_alt', sanitize_text_field( $fi['alt'] ) );
		}
		update_post_meta( $att, SEOA_Posts::META_MEDIA_ID, $media_id );
		return (int) $att;
	}
}
