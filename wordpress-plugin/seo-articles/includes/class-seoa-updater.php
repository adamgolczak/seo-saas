<?php
/**
 * Updates served by the app (D3), through the `Update URI` header and the
 * `update_plugins_{hostname}` filter (WordPress 5.8+). WordPress runs it
 * about twice a day; the answer is cached for 6 hours.
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Updater {
	const CACHE = 'seoa_update_info';

	public static function init() {
		$data = get_file_data( SEOA_FILE, array( 'uri' => 'Update URI' ) );
		$host = wp_parse_url( $data['uri'], PHP_URL_HOST );
		if ( $host ) {
			add_filter( 'update_plugins_' . $host, array( __CLASS__, 'check' ), 10, 4 );
		}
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
			set_site_transient( self::CACHE, $info, 6 * HOUR_IN_SECONDS );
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
