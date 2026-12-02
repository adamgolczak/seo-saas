<?php
/**
 * Our posts in WordPress: lookup by the app's ref, content hash, and
 * reports of posts a person edited in WordPress (D23).
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Posts {
	const META_REF       = '_seoa_ref';
	const META_LAST_HASH = '_seoa_last_hash';
	const META_SCHEMA    = '_seoa_schema';
	const META_SEO       = '_seoa_seo';
	const META_MEDIA_ID  = '_seoa_media_id';
	// The last command that wrote the post, the hash it left and its result,
	// so a repeated command (lost ack) is acked again, not refused.
	const META_CMD_ID     = '_seoa_cmd_id';
	const META_CMD_HASH   = '_seoa_cmd_hash';
	const META_CMD_RESULT = '_seoa_cmd_result';
	const QUEUE          = 'seoa_change_queue';
	const QUEUE_MAX      = 50;

	/** True while we write a post ourselves, so our own saves aren't reported. */
	public static $writing = false;

	public static function init() {
		add_action( 'wp_after_insert_post', array( __CLASS__, 'after_save' ), 20, 4 );
		add_action( 'before_delete_post', array( __CLASS__, 'before_delete' ), 10, 1 );
	}

	/** The post (any status, including trash) carrying this ref, or null. */
	public static function find_by_ref( $ref ) {
		$ids = get_posts(
			array(
				'post_type'        => 'post',
				'post_status'      => array( 'publish', 'future', 'draft', 'pending', 'private', 'trash' ),
				'meta_key'         => self::META_REF,
				'meta_value'       => $ref,
				'fields'           => 'ids',
				'posts_per_page'   => 1,
				'orderby'          => 'ID',
				'order'            => 'ASC',
				'suppress_filters' => true,
				'no_found_rows'    => true,
			)
		);
		return $ids ? get_post( $ids[0] ) : null;
	}

	/** Hash of what a person can change: title, content, excerpt, slug, status. */
	public static function content_hash( $post ) {
		return hash(
			'sha256',
			implode( "\n", array( $post->post_title, $post->post_content, $post->post_excerpt, $post->post_name, $post->post_status ) )
		);
	}

	/** Snapshot sent to the app with a change report. */
	public static function snapshot( $post ) {
		$seo = array();
		if ( 'yoast' === SEOA_Settings::seo_plugin() ) {
			$seo = array(
				'title'       => (string) get_post_meta( $post->ID, '_yoast_wpseo_title', true ),
				'description' => (string) get_post_meta( $post->ID, '_yoast_wpseo_metadesc', true ),
			);
		} elseif ( 'rank_math' === SEOA_Settings::seo_plugin() ) {
			$seo = array(
				'title'       => (string) get_post_meta( $post->ID, 'rank_math_title', true ),
				'description' => (string) get_post_meta( $post->ID, 'rank_math_description', true ),
			);
		}
		return array(
			'ref'            => (string) get_post_meta( $post->ID, self::META_REF, true ),
			'wp_post_id'     => (int) $post->ID,
			'modified_gmt'   => $post->post_modified_gmt,
			'content_hash'   => self::content_hash( $post ),
			'status'         => $post->post_status,
			'title'          => $post->post_title,
			'content'        => $post->post_content,
			'excerpt'        => $post->post_excerpt,
			'slug'           => $post->post_name,
			'permalink'      => get_permalink( $post ),
			'author'         => (int) $post->post_author,
			'categories'     => array_map( 'intval', wp_get_object_terms( $post->ID, 'category', array( 'fields' => 'ids' ) ) ),
			'tags'           => array_map( 'intval', wp_get_object_terms( $post->ID, 'post_tag', array( 'fields' => 'ids' ) ) ),
			'featured_image' => (int) get_post_thumbnail_id( $post ),
			'seo'            => $seo,
		);
	}

	/** wp_after_insert_post: a person saved one of our posts in WordPress. */
	public static function after_save( $post_id, $post, $update, $post_before ) {
		if ( self::$writing || ! $update || wp_is_post_revision( $post_id ) || wp_is_post_autosave( $post_id ) ) {
			return;
		}
		if ( get_current_user_id() <= 0 ) {
			return; // cron (scheduled publish) or other automated saves
		}
		$ref = get_post_meta( $post_id, self::META_REF, true );
		if ( ! $ref ) {
			return;
		}
		$hash = self::content_hash( $post );
		if ( get_post_meta( $post_id, self::META_LAST_HASH, true ) === $hash ) {
			return; // nothing the app tracks changed (e.g. only a custom field)
		}
		self::queue_report( self::snapshot( $post ) );
		update_post_meta( $post_id, self::META_LAST_HASH, $hash );
	}

	/** A person deletes one of our posts permanently. */
	public static function before_delete( $post_id ) {
		if ( self::$writing ) {
			return;
		}
		$ref = get_post_meta( $post_id, self::META_REF, true );
		$post = get_post( $post_id );
		if ( ! $ref || ! $post || 'post' !== $post->post_type ) {
			return;
		}
		$report                 = self::snapshot( $post );
		$report['status']       = 'deleted';
		$report['content_hash'] = hash( 'sha256', 'deleted:' . $post_id );
		$report['modified_gmt'] = gmdate( 'Y-m-d H:i:s' );
		self::queue_report( $report );
	}

	/** Report a post's current state now (used when a push was refused). */
	public static function after_save_forced( $post ) {
		self::queue_report( self::snapshot( $post ) );
		update_post_meta( $post->ID, self::META_LAST_HASH, self::content_hash( $post ) );
	}

	private static function queue_report( $report ) {
		$queue = get_option( self::QUEUE, array() );
		if ( ! is_array( $queue ) ) {
			$queue = array();
		}
		$queue[ (string) $report['wp_post_id'] ] = $report; // newest state per post wins
		if ( count( $queue ) > self::QUEUE_MAX ) {
			$queue = array_slice( $queue, -self::QUEUE_MAX, null, true );
		}
		update_option( self::QUEUE, $queue, false );
		// Tell the app soon, not only at the next 5-minute poll.
		if ( ! wp_next_scheduled( 'seoa_pull_now' ) ) {
			wp_schedule_single_event( time() + 30, 'seoa_pull_now' );
		}
	}

	/** Reports to send with the next pull (at most 20, each up to ~1 MB of content). */
	public static function pending_reports() {
		$queue = get_option( self::QUEUE, array() );
		return is_array( $queue ) ? array_slice( array_values( $queue ), 0, 20 ) : array();
	}

	/** Drop reports the app has stored, unless the post changed again meanwhile. */
	public static function clear_reports( $sent ) {
		$queue = get_option( self::QUEUE, array() );
		if ( ! is_array( $queue ) ) {
			return;
		}
		foreach ( $sent as $report ) {
			$key = (string) $report['wp_post_id'];
			if ( isset( $queue[ $key ] ) && $queue[ $key ]['content_hash'] === $report['content_hash'] ) {
				unset( $queue[ $key ] );
			}
		}
		update_option( self::QUEUE, $queue, false );
	}

	/** Our posts that are published (dashboard widget). */
	public static function count_published() {
		$q = new WP_Query(
			array(
				'post_type'      => 'post',
				'post_status'    => 'publish',
				'meta_key'       => self::META_REF,
				'fields'         => 'ids',
				'posts_per_page' => 1,
			)
		);
		return (int) $q->found_posts;
	}
}
