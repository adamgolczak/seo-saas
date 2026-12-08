<?php
/**
 * Full site sync: users who can write posts (no e-mail addresses),
 * categories and tags, posts and pages. Sent to the app in pages; the last
 * page of each part lists every ID so the app can mark removed ones.
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Sync {
	const PAGE = 200;

	/** @return array|WP_Error counts per part */
	public static function run() {
		$counts = array();
		foreach ( array( 'users', 'terms', 'posts' ) as $part ) {
			$r = call_user_func( array( __CLASS__, 'sync_' . $part ) );
			if ( is_wp_error( $r ) ) {
				return $r;
			}
			$counts[ $part ] = $r;
		}
		return $counts;
	}

	private static function send( $part, $items, $last, $all_ids = null ) {
		$body = array(
			'part'  => $part,
			'items' => $items,
			'last'  => $last,
		);
		if ( $last && null !== $all_ids ) {
			$body['all_ids'] = $all_ids;
		}
		$r = SEOA_Client::post( 'sync', $body, array( 'timeout' => 60 ) );
		return is_wp_error( $r ) ? $r : true;
	}

	private static function sync_users() {
		$users = get_users(
			array(
				'capability' => 'edit_posts',
				'orderby'    => 'ID',
				'fields'     => 'all',
				'number'     => 500,
			)
		);
		$items = array();
		foreach ( $users as $u ) {
			$items[] = array(
				'id'           => (int) $u->ID,
				'display_name' => $u->display_name,
				'roles'        => array_values( (array) $u->roles ),
				'bio'          => (string) get_user_meta( $u->ID, 'description', true ),
				'profile_url'  => get_author_posts_url( $u->ID ),
			);
		}
		$r = self::send( 'users', $items, true, wp_list_pluck( $items, 'id' ) );
		return is_wp_error( $r ) ? $r : count( $items );
	}

	private static function sync_terms() {
		$all   = array(
			'category' => array(),
			'post_tag' => array(),
		);
		$terms = get_terms(
			array(
				'taxonomy'   => array( 'category', 'post_tag' ),
				'hide_empty' => false,
				'number'     => 0,
				'orderby'    => 'term_id',
			)
		);
		if ( is_wp_error( $terms ) ) {
			return $terms;
		}
		$items   = array();
		$default = (int) get_option( 'default_category' );
		foreach ( $terms as $t ) {
			$all[ $t->taxonomy ][] = (int) $t->term_id;
			$item                  = array(
				'taxonomy' => $t->taxonomy,
				'id'       => (int) $t->term_id,
				'name'     => html_entity_decode( $t->name, ENT_QUOTES, 'UTF-8' ),
				'slug'     => $t->slug,
				'parent'   => (int) $t->parent,
				'count'    => (int) $t->count,
			);
			if ( 'category' === $t->taxonomy ) {
				// Since 0.1.4: the "Kategorie" screen in the app (D142).
				$item['description'] = html_entity_decode( (string) $t->description, ENT_QUOTES, 'UTF-8' );
				$item['default']     = $default === (int) $t->term_id;
			}
			$items[] = $item;
		}
		$chunks = $items ? array_chunk( $items, 500 ) : array( array() );
		$n      = count( $chunks );
		foreach ( $chunks as $i => $chunk ) {
			$r = self::send( 'terms', $chunk, $i === $n - 1, $all );
			if ( is_wp_error( $r ) ) {
				return $r;
			}
		}
		return count( $items );
	}

	private static function sync_posts() {
		$statuses = array( 'publish', 'future', 'draft', 'pending', 'private' );
		$all      = get_posts(
			array(
				'post_type'        => array( 'post', 'page' ),
				'post_status'      => $statuses,
				'fields'           => 'ids',
				'posts_per_page'   => -1,
				'orderby'          => 'ID',
				'order'            => 'ASC',
				'suppress_filters' => true,
				'no_found_rows'    => true,
			)
		);
		$all    = array_map( 'intval', $all );
		$chunks = $all ? array_chunk( $all, self::PAGE ) : array( array() );
		$n      = count( $chunks );
		foreach ( $chunks as $i => $ids ) {
			$items = array();
			foreach ( $ids as $id ) {
				$p = get_post( $id );
				if ( ! $p ) {
					continue;
				}
				$items[] = array(
					'id'           => (int) $p->ID,
					'type'         => $p->post_type,
					'status'       => $p->post_status,
					'title'        => html_entity_decode( get_the_title( $p ), ENT_QUOTES, 'UTF-8' ),
					'permalink'    => get_permalink( $p ),
					'slug'         => $p->post_name,
					'author'       => (int) $p->post_author,
					'modified_gmt' => $p->post_modified_gmt,
					'content_hash' => SEOA_Posts::content_hash( $p ),
				);
			}
			$r = self::send( 'posts', $items, $i === $n - 1, $all );
			if ( is_wp_error( $r ) ) {
				return $r;
			}
		}
		return count( $all );
	}
}
