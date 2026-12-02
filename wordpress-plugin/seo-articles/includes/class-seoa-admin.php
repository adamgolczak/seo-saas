<?php
/**
 * WordPress side of the UI: Settings → Artykuły SEO (connect, disconnect,
 * check now), a dashboard widget and a notice when the connection breaks.
 * Everything else happens in the app.
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Admin {
	const PAGE = 'seo-articles';
	const CAP  = 'manage_options';

	public static function init() {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'admin_post_seoa_connect', array( __CLASS__, 'start_connect' ) );
		add_action( 'admin_post_seoa_connect_callback', array( __CLASS__, 'connect_callback' ) );
		add_action( 'admin_post_seoa_disconnect', array( __CLASS__, 'disconnect' ) );
		add_action( 'admin_post_seoa_check_now', array( __CLASS__, 'check_now' ) );
		add_action( 'wp_dashboard_setup', array( __CLASS__, 'dashboard' ) );
		add_action( 'admin_notices', array( __CLASS__, 'notices' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( SEOA_FILE ), array( __CLASS__, 'action_links' ) );
	}

	public static function page_url( $args = array() ) {
		return add_query_arg( array_merge( array( 'page' => self::PAGE ), $args ), admin_url( 'options-general.php' ) );
	}

	public static function menu() {
		add_options_page(
			__( 'SEO Articles', 'seo-articles' ),
			__( 'SEO Articles', 'seo-articles' ),
			self::CAP,
			self::PAGE,
			array( __CLASS__, 'render' )
		);
	}

	public static function action_links( $links ) {
		array_unshift( $links, '<a href="' . esc_url( self::page_url() ) . '">' . esc_html__( 'Settings', 'seo-articles' ) . '</a>' );
		return $links;
	}

	private static function guard( $nonce_action = null ) {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'seo-articles' ), 403 );
		}
		if ( $nonce_action ) {
			check_admin_referer( $nonce_action );
		}
	}

	private static function back( $args ) {
		wp_safe_redirect( self::page_url( $args ) );
		exit;
	}

	/** Step 1: send the browser to the app with state and a PKCE challenge. */
	public static function start_connect() {
		self::guard( 'seoa_connect' );
		$state    = SEOA_Signer::b64url( random_bytes( 24 ) );
		$verifier = SEOA_Signer::b64url( random_bytes( 32 ) );
		set_transient(
			'seoa_connect_' . get_current_user_id(),
			array(
				'state'    => $state,
				'verifier' => $verifier,
			),
			15 * MINUTE_IN_SECONDS
		);
		$url = add_query_arg(
			array(
				'site_url'   => rawurlencode( home_url( '/' ) ),
				'return_url' => rawurlencode( admin_url( 'admin-post.php?action=seoa_connect_callback' ) ),
				'state'      => $state,
				'challenge'  => SEOA_Signer::b64url( hash( 'sha256', $verifier, true ) ),
			),
			untrailingslashit( SEOA_APP_URL ) . '/app/connect'
		);
		wp_redirect( $url ); // phpcs:ignore WordPress.Security.SafeRedirect -- the app is on another host
		exit;
	}

	/** Step 3: back from the app with code + state; exchange server-to-server. */
	public static function connect_callback() {
		self::guard();
		$key     = 'seoa_connect_' . get_current_user_id();
		$pending = get_transient( $key );
		delete_transient( $key );
		// phpcs:disable WordPress.Security.NonceVerification -- `state` is the CSRF check here.
		$state = isset( $_GET['state'] ) ? sanitize_text_field( wp_unslash( $_GET['state'] ) ) : '';
		$code  = isset( $_GET['code'] ) ? sanitize_text_field( wp_unslash( $_GET['code'] ) ) : '';
		$error = isset( $_GET['error'] ) ? sanitize_key( wp_unslash( $_GET['error'] ) ) : '';
		// phpcs:enable
		if ( ! is_array( $pending ) || '' === $state || ! hash_equals( $pending['state'], $state ) ) {
			self::back( array( 'seoa_msg' => 'bad_state' ) );
		}
		if ( 'cancelled' === $error ) {
			self::back( array( 'seoa_msg' => 'cancelled' ) );
		}
		if ( $error ) {
			// e.g. url_taken: the app refused before issuing a code.
			self::back(
				array(
					'seoa_msg' => 'failed',
					'seoa_err' => $error,
				)
			);
		}
		$r = SEOA_Client::exchange_code( $code, $pending['verifier'] );
		if ( is_wp_error( $r ) ) {
			SEOA_Settings::update_state( array( 'last_error' => 'connect_' . $r->get_error_code() ) );
			self::back(
				array(
					'seoa_msg' => 'failed',
					'seoa_err' => $r->get_error_code(),
				)
			);
		}
		SEOA_Settings::save_connection( $r['site_id'], $r['secret'], (int) $r['key_version'] );
		SEOA_Runner::ensure_scheduled();
		SEOA_Runner::schedule_now();
		self::back( array( 'seoa_msg' => 'connected' ) );
	}

	public static function disconnect() {
		self::guard( 'seoa_disconnect' );
		// Best effort; we forget the secret anyway. With our address, so a
		// staging copy only forgets its own copy and the live site stays
		// connected (the app answers site_moved).
		SEOA_Client::post( 'disconnect', array( 'home_url' => home_url( '/' ) ) );
		SEOA_Settings::forget_connection( 'disconnected' );
		self::back( array( 'seoa_msg' => 'disconnected' ) );
	}

	public static function check_now() {
		self::guard( 'seoa_check_now' );
		// Ask the app again even if it answered site_moved before.
		SEOA_Settings::update_state( array( 'site_moved' => null ) );
		$r = SEOA_Runner::pull();
		if ( is_wp_error( $r ) ) {
			self::back(
				array(
					'seoa_msg' => 'check_failed',
					'seoa_err' => $r->get_error_code(),
				)
			);
		}
		self::back( array( 'seoa_msg' => 'checked' ) );
	}

	private static function messages() {
		return array(
			'connected'    => array( 'success', __( 'Connected. Your site data is being sent to the app.', 'seo-articles' ) ),
			'disconnected' => array( 'success', __( 'Disconnected. Published articles stay on your site.', 'seo-articles' ) ),
			'cancelled'    => array( 'warning', __( 'Connection cancelled.', 'seo-articles' ) ),
			'bad_state'    => array( 'error', __( 'The connection link expired or was opened in another browser. Click "Connect" again.', 'seo-articles' ) ),
			'failed'       => array( 'error', __( 'Could not connect. Click "Connect" again.', 'seo-articles' ) ),
			'checked'      => array( 'success', __( 'Checked with the app.', 'seo-articles' ) ),
			'check_failed' => array( 'error', __( 'Could not reach the app.', 'seo-articles' ) ),
		);
	}

	/** Errors with their own explanation (shown instead of the generic text and code). */
	private static function error_texts() {
		return array(
			'url_taken'  => __( 'This site is connected to another account in the app. Contact us.', 'seo-articles' ),
			'ip_host'    => __( 'The site address is an IP address. Set an address with a domain in Settings → General and connect again.', 'seo-articles' ),
			'site_moved' => self::moved_text(),
		);
	}

	private static function moved_text() {
		return __( 'The address of this site differs from the connected one. If the site moved, connect it again.', 'seo-articles' );
	}

	private static function ago( $ts ) {
		/* translators: %s: human time difference, e.g. "5 mins" */
		return $ts ? sprintf( __( '%s ago', 'seo-articles' ), human_time_diff( (int) $ts ) ) : __( 'never', 'seo-articles' );
	}

	public static function render() {
		if ( ! current_user_can( self::CAP ) ) {
			return;
		}
		$conn  = SEOA_Settings::connection();
		$state = SEOA_Settings::state();
		// phpcs:disable WordPress.Security.NonceVerification -- display only.
		$msg = isset( $_GET['seoa_msg'] ) ? sanitize_key( wp_unslash( $_GET['seoa_msg'] ) ) : '';
		$err = isset( $_GET['seoa_err'] ) ? sanitize_key( wp_unslash( $_GET['seoa_err'] ) ) : '';
		// phpcs:enable
		$messages = self::messages();
		$errors   = self::error_texts();
		$moved    = $conn && SEOA_Settings::moved();
		echo '<div class="wrap"><h1>' . esc_html__( 'SEO Articles', 'seo-articles' ) . '</h1>';
		if ( isset( $messages[ $msg ] ) && isset( $errors[ $err ] ) ) {
			printf( '<div class="notice notice-error"><p>%s</p></div>', esc_html( $errors[ $err ] ) );
		} elseif ( isset( $messages[ $msg ] ) ) {
			printf(
				'<div class="notice notice-%1$s"><p>%2$s%3$s</p></div>',
				esc_attr( $messages[ $msg ][0] ),
				esc_html( $messages[ $msg ][1] ),
				$err ? ' <code>' . esc_html( $err ) . '</code>' : ''
			);
		}
		if ( $moved && 'site_moved' !== $err ) {
			printf( '<div class="notice notice-warning"><p>%s</p></div>', esc_html( self::moved_text() ) );
		}
		echo '<p>' . esc_html__( 'This plugin connects your site to the SEO Articles app. Articles are planned, written and reviewed in the app; the plugin publishes them here.', 'seo-articles' ) . '</p>';

		echo '<table class="form-table" role="presentation"><tbody>';
		if ( $moved ) {
			$status = __( 'Paused: the site address changed', 'seo-articles' );
		} elseif ( $conn ) {
			$status = __( 'Connected', 'seo-articles' );
		} else {
			$status = 'revoked' === $state['status'] ? __( 'Disconnected by the app', 'seo-articles' ) : __( 'Not connected', 'seo-articles' );
		}
		printf( '<tr><th>%s</th><td><strong>%s</strong></td></tr>', esc_html__( 'Status', 'seo-articles' ), esc_html( $status ) );
		if ( $conn ) {
			printf( '<tr><th>%s</th><td>%s</td></tr>', esc_html__( 'Last contact with the app', 'seo-articles' ), esc_html( self::ago( $state['last_ok_at'] ) ) );
			if ( $state['last_error'] ) {
				printf( '<tr><th>%s</th><td><code>%s</code></td></tr>', esc_html__( 'Last error', 'seo-articles' ), esc_html( $state['last_error'] ) );
			}
			if ( $state['keep_mode'] ) {
				printf( '<tr><th>%s</th><td>%s</td></tr>', esc_html__( 'Subscription', 'seo-articles' ), esc_html__( 'Inactive: no new articles. Published articles and their structured data stay.', 'seo-articles' ) );
			}
			printf( '<tr><th>%s</th><td>%s</td></tr>', esc_html__( 'SEO plugin', 'seo-articles' ), esc_html( SEOA_Settings::seo_plugin() ) );
			if ( defined( 'DISABLE_WP_CRON' ) && DISABLE_WP_CRON ) {
				printf( '<tr><th>%s</th><td>%s</td></tr>', esc_html__( 'WP-Cron', 'seo-articles' ), esc_html__( 'Disabled on this site. Make sure your server runs wp-cron.php regularly.', 'seo-articles' ) );
			}
		}
		echo '</tbody></table>';

		$post = admin_url( 'admin-post.php' );
		if ( $moved ) {
			echo '<p>' . esc_html__( 'If this is a copy of your site (for example a staging site), click "Disconnect": only this copy forgets the connection, the original site stays connected. If the site really moved to this address, click "Connect again".', 'seo-articles' ) . '</p>';
			echo '<form method="post" action="' . esc_url( $post ) . '" style="display:inline-block;margin-right:12px">';
			wp_nonce_field( 'seoa_connect' );
			echo '<input type="hidden" name="action" value="seoa_connect" />';
			submit_button( __( 'Connect again', 'seo-articles' ), 'primary', 'submit', false );
			echo '</form>';
			echo '<form method="post" action="' . esc_url( $post ) . '" style="display:inline-block">';
			wp_nonce_field( 'seoa_disconnect' );
			echo '<input type="hidden" name="action" value="seoa_disconnect" />';
			submit_button( __( 'Disconnect', 'seo-articles' ), 'delete', 'submit', false );
			echo '</form>';
		} elseif ( $conn ) {
			printf(
				'<p><a class="button button-primary" href="%s" target="_blank" rel="noopener">%s</a></p>',
				esc_url( untrailingslashit( SEOA_APP_URL ) . '/app/sites/' . rawurlencode( $conn['site_id'] ) ),
				esc_html__( 'Open the app', 'seo-articles' )
			);
			echo '<form method="post" action="' . esc_url( $post ) . '" style="display:inline-block;margin-right:12px">';
			wp_nonce_field( 'seoa_check_now' );
			echo '<input type="hidden" name="action" value="seoa_check_now" />';
			submit_button( __( 'Check now', 'seo-articles' ), 'secondary', 'submit', false );
			echo '</form>';
			echo '<form method="post" action="' . esc_url( $post ) . '" style="display:inline-block" onsubmit="return confirm(' . esc_attr( wp_json_encode( __( 'Disconnect this site? New articles will not be published until you connect again.', 'seo-articles' ) ) ) . ');">';
			wp_nonce_field( 'seoa_disconnect' );
			echo '<input type="hidden" name="action" value="seoa_disconnect" />';
			submit_button( __( 'Disconnect', 'seo-articles' ), 'delete', 'submit', false );
			echo '</form>';
		} else {
			echo '<p>' . esc_html__( 'Click "Connect", log in to the app and confirm. You will come back here automatically.', 'seo-articles' ) . '</p>';
			echo '<form method="post" action="' . esc_url( $post ) . '">';
			wp_nonce_field( 'seoa_connect' );
			echo '<input type="hidden" name="action" value="seoa_connect" />';
			submit_button( __( 'Connect', 'seo-articles' ), 'primary', 'submit', false );
			echo '</form>';
		}
		echo '</div>';
	}

	public static function dashboard() {
		if ( current_user_can( 'edit_posts' ) ) {
			wp_add_dashboard_widget( 'seoa_dashboard', __( 'SEO Articles', 'seo-articles' ), array( __CLASS__, 'render_widget' ) );
		}
	}

	public static function render_widget() {
		$conn  = SEOA_Settings::connection();
		$state = SEOA_Settings::state();
		if ( ! $conn ) {
			echo '<p>' . esc_html__( 'Not connected.', 'seo-articles' ) . '</p>';
			if ( current_user_can( self::CAP ) ) {
				printf( '<p><a href="%s">%s</a></p>', esc_url( self::page_url() ), esc_html__( 'Connect your site', 'seo-articles' ) );
			}
			return;
		}
		printf(
			'<p>%s</p>',
			esc_html(
				sprintf(
					/* translators: %d: number of published articles */
					_n( '%d article published by SEO Articles.', '%d articles published by SEO Articles.', SEOA_Posts::count_published(), 'seo-articles' ),
					SEOA_Posts::count_published()
				)
			)
		);
		/* translators: %s: e.g. "5 mins ago" */
		printf( '<p>%s</p>', esc_html( sprintf( __( 'Last contact with the app: %s', 'seo-articles' ), self::ago( $state['last_ok_at'] ) ) ) );
		printf(
			'<p><a href="%s" target="_blank" rel="noopener">%s</a></p>',
			esc_url( untrailingslashit( SEOA_APP_URL ) . '/app/sites/' . rawurlencode( $conn['site_id'] ) ),
			esc_html__( 'Content calendar and articles in the app', 'seo-articles' )
		);
	}

	/** Broken connection: tell admins on the dashboard, plugins and our page. */
	public static function notices() {
		if ( ! current_user_can( self::CAP ) ) {
			return;
		}
		$screen = get_current_screen();
		if ( ! $screen || ! in_array( $screen->id, array( 'dashboard', 'plugins' ), true ) ) {
			return;
		}
		$conn  = SEOA_Settings::connection();
		$state = SEOA_Settings::state();
		if ( ! $conn && 'revoked' === $state['status'] ) {
			$text = __( 'SEO Articles: the connection with the app was ended. New articles will not be published.', 'seo-articles' );
		} elseif ( $conn && SEOA_Settings::moved() ) {
			$text = __( 'SEO Articles: the address of this site differs from the connected one. New articles will not be published here.', 'seo-articles' );
		} elseif ( $conn && $state['last_error'] && $state['last_ok_at'] && time() - (int) $state['last_ok_at'] > 6 * HOUR_IN_SECONDS ) {
			$text = __( 'SEO Articles: the plugin cannot reach the app. New articles will not be published.', 'seo-articles' );
		} else {
			return;
		}
		printf(
			'<div class="notice notice-warning"><p>%s <a href="%s">%s</a></p></div>',
			esc_html( $text ),
			esc_url( self::page_url() ),
			esc_html__( 'Settings', 'seo-articles' )
		);
	}
}
