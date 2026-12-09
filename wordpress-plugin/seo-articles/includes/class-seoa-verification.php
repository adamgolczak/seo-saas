<?php
/**
 * Google Search Console verification (D170). The app asks Google for a
 * META token and sends it with the `set_site_verification` command; we
 * print the tag in <head> on every front-end page. It stays after the
 * site is verified: Google checks ownership again from time to time.
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Verification {
	const OPTION = 'seoa_google_verification';

	public static function init() {
		add_action( 'wp_head', array( __CLASS__, 'print_tag' ), 1 );
	}

	/** Store the token (command payload `google`). */
	public static function set( $payload ) {
		$token = isset( $payload['google'] ) ? (string) $payload['google'] : '';
		if ( ! preg_match( '/^[A-Za-z0-9_-]{10,200}$/', $token ) ) {
			return new WP_Error( 'bad_payload', 'google token' );
		}
		update_option( self::OPTION, $token, true );
		return array( 'google' => true );
	}

	public static function print_tag() {
		$token = get_option( self::OPTION );
		if ( is_string( $token ) && '' !== $token ) {
			echo '<meta name="google-site-verification" content="' . esc_attr( $token ) . '" />' . "\n";
		}
	}
}
