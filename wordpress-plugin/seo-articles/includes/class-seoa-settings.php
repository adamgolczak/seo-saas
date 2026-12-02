<?php
/**
 * Stored plugin state. The secret lives in a non-autoloaded option.
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Settings {
	const CONNECTION = 'seoa_connection';
	const STATE      = 'seoa_state';
	const INSTALL_ID = 'seoa_install_id';

	/** Connection: site_id, secret, key_version, home_url, connected_at; or null. */
	public static function connection() {
		$c = get_option( self::CONNECTION );
		if ( ! is_array( $c ) || empty( $c['site_id'] ) || empty( $c['secret'] ) || empty( $c['key_version'] ) ) {
			return null;
		}
		return $c;
	}

	public static function save_connection( $site_id, $secret, $key_version ) {
		update_option(
			self::CONNECTION,
			array(
				'site_id'      => $site_id,
				'secret'       => $secret,
				'key_version'  => (int) $key_version,
				'home_url'     => home_url( '/' ),
				'connected_at' => time(),
			),
			false
		);
		self::update_state(
			array(
				'status'     => 'connected',
				'last_error' => null,
				'site_moved' => null,
			)
		);
	}

	public static function forget_connection( $status ) {
		delete_option( self::CONNECTION );
		self::update_state(
			array(
				'status'     => $status,
				'site_moved' => null,
			)
		);
	}

	/**
	 * Connections made before 0.1.1 have no home_url: store it once the app
	 * has accepted a pull from this address.
	 */
	public static function remember_home_url() {
		$c = self::connection();
		if ( $c && empty( $c['home_url'] ) ) {
			$c['home_url'] = home_url( '/' );
			update_option( self::CONNECTION, $c, false );
		}
	}

	/**
	 * Normalised home URL, like the app's home_url_key: host without "www.",
	 * port unless default, path without trailing slash; no scheme, so http
	 * and https are the same site.
	 */
	public static function url_key( $url ) {
		$p = wp_parse_url( (string) $url );
		if ( ! is_array( $p ) || empty( $p['host'] ) ) {
			return '';
		}
		$host   = rtrim( preg_replace( '/^www\./', '', strtolower( $p['host'] ) ), '.' );
		$scheme = isset( $p['scheme'] ) ? strtolower( $p['scheme'] ) : 'https';
		$port   = isset( $p['port'] ) ? (int) $p['port'] : 0;
		$port   = ( ! $port || ( 'http' === $scheme && 80 === $port ) || ( 'https' === $scheme && 443 === $port ) ) ? '' : ':' . $port;
		$path   = isset( $p['path'] ) ? rawurldecode( $p['path'] ) : '';
		$path   = function_exists( 'mb_strtolower' ) ? mb_strtolower( $path, 'UTF-8' ) : strtolower( $path );
		return $host . $port . rtrim( $path, '/' );
	}

	/**
	 * This WordPress is not at the address it was connected from: a staging
	 * copy or migrated clone (it carries the live site's secret), or a moved
	 * site. Such a copy must not pull: it would take the live site's
	 * commands. Also true after the app answered `site_moved` for the
	 * current address (until the address changes or "Check now").
	 */
	public static function moved() {
		$c = self::connection();
		if ( ! $c ) {
			return false;
		}
		$now = self::url_key( home_url( '/' ) );
		if ( ! empty( $c['home_url'] ) && self::url_key( $c['home_url'] ) !== $now ) {
			return true;
		}
		$moved = self::state()['site_moved'];
		return is_string( $moved ) && $moved === $now;
	}

	/** Random ID of this install, created once, sent with the connect exchange. */
	public static function install_id() {
		$id = get_option( self::INSTALL_ID );
		if ( ! is_string( $id ) || ! preg_match( '/^[A-Za-z0-9_-]{16,64}$/', $id ) ) {
			$id = SEOA_Signer::b64url( random_bytes( 24 ) );
			update_option( self::INSTALL_ID, $id, false );
		}
		return $id;
	}

	/**
	 * status (never | connected | disconnected | revoked), last_pull_at,
	 * last_ok_at, last_error, clock_offset, keep_mode, site_moved (the
	 * address key the app answered `site_moved` for, or null).
	 */
	public static function state() {
		$s = get_option( self::STATE );
		return wp_parse_args(
			is_array( $s ) ? $s : array(),
			array(
				'status'       => 'never',
				'last_pull_at' => 0,
				'last_ok_at'   => 0,
				'last_error'   => null,
				'clock_offset' => 0,
				'keep_mode'    => false,
				'site_moved'   => null,
			)
		);
	}

	public static function update_state( $changes ) {
		update_option( self::STATE, array_merge( self::state(), $changes ), false );
	}

	/** Which SEO plugin is active: yoast | rank_math | none. */
	public static function seo_plugin() {
		if ( defined( 'WPSEO_VERSION' ) ) {
			return 'yoast';
		}
		if ( class_exists( 'RankMath' ) || defined( 'RANK_MATH_VERSION' ) ) {
			return 'rank_math';
		}
		return 'none';
	}

	/** Another SEO plugin we don't integrate with prints its own meta tags. */
	public static function other_seo_plugin_active() {
		return defined( 'AIOSEO_VERSION' ) || defined( 'SEOPRESS_VERSION' ) || defined( 'THE_SEO_FRAMEWORK_VERSION' );
	}

	/** What we report at connect and every pull. */
	public static function env() {
		return array(
			'plugin_version' => SEOA_VERSION,
			'wp_version'     => get_bloginfo( 'version' ),
			'php_version'    => PHP_VERSION,
			'seo_plugin'     => self::seo_plugin(),
			'home_url'       => home_url( '/' ),
			'site_url'       => site_url( '/' ),
			'ajax_url'       => admin_url( 'admin-ajax.php' ),
			'cron_url'       => site_url( 'wp-cron.php' ),
			'admin_url'      => admin_url(),
			'locale'         => get_locale(),
			'timezone'       => wp_timezone_string(),
			'cron_disabled'  => defined( 'DISABLE_WP_CRON' ) && DISABLE_WP_CRON,
		);
	}
}
