<?php
/**
 * Updates served by the app (D3), through the `Update URI` header and the
 * `update_plugins_{hostname}` filter (WordPress 5.8+). WordPress runs it
 * about twice a day (hourly on the Plugins screen, every minute on Kokpit →
 * Aktualizacje); our answer is cached for an hour, and opening Aktualizacje
 * ("Sprawdź ponownie") clears it, so a new release shows at once.
 *
 * Automatic updates (since 0.1.5): the plugin adds itself once to
 * WordPress's own list of auto-updated plugins (`auto_update_plugins`, the
 * same list the "Włącz automatyczne aktualizacje" link on Wtyczki writes).
 * Turning it off there stays off: we never add it again.
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Updater {
	const CACHE = 'seoa_update_info';
	const AUTO_SET = 'seoa_auto_update_set';

	public static function init() {
		$data = get_file_data( SEOA_FILE, array( 'uri' => 'Update URI' ) );
		$host = wp_parse_url( $data['uri'], PHP_URL_HOST );
		if ( $host ) {
			add_filter( 'update_plugins_' . $host, array( __CLASS__, 'check' ), 10, 4 );
		}
		add_action( 'load-update-core.php', array( __CLASS__, 'clear_cache' ) );
		add_action( 'init', array( __CLASS__, 'enable_auto_update_once' ) );
	}

	public static function clear_cache() {
		delete_site_transient( self::CACHE );
	}

	/** Put the plugin on WordPress's auto-update list, once per install. */
	public static function enable_auto_update_once() {
		if ( get_option( self::AUTO_SET ) ) {
			return;
		}
		$file = plugin_basename( SEOA_FILE );
		$list = (array) get_site_option( 'auto_update_plugins', array() );
		if ( ! in_array( $file, $list, true ) ) {
			$list[] = $file;
			update_site_option( 'auto_update_plugins', array_values( array_unique( $list ) ) );
		}
		update_option( self::AUTO_SET, 1, true );
	}

	public static function check( $update, $plugin_data, $plugin_file, $locales ) {
		if ( plugin_basename( SEOA_FILE ) !== $plugin_file ) {
			return $update;
		}
		$info = get_site_transient( self::CACHE );
		if ( ! is_array( $info ) ) {
			$res  = wp_remote_get( untrailingslashit( SEOA_API_URL ) . '/api/plugin/v1/update', array( 'timeout' => 10 ) );
			$info = array();
			if ( ! is_wp_error( $res ) && 200 === (int) wp_remote_retrieve_response_code( $res ) ) {
				$json = json_decode( wp_remote_retrieve_body( $res ), true );
				if ( is_array( $json ) && ! empty( $json['version'] ) && ! empty( $json['package'] ) ) {
					$info = $json;
				}
			}
			set_site_transient( self::CACHE, $info, HOUR_IN_SECONDS );
		}
		if ( empty( $info['version'] ) ) {
			return $update;
		}
		return array(
			'slug'         => 'seo-articles',
			'version'      => $info['version'],
			'package'      => $info['package'],
			'url'          => isset( $info['url'] ) ? $info['url'] : '',
			'requires_php' => isset( $info['requires_php'] ) ? $info['requires_php'] : '',
		);
	}
}
