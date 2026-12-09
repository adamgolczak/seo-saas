<?php
/**
 * Removed through the Plugins screen: delete our options. Post meta stays
 * (it is harmless and keeps the articles' history if the plugin returns).
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

foreach ( array( 'seoa_connection', 'seoa_state', 'seoa_install_id', 'seoa_seen_nonces', 'seoa_change_queue', 'seoa_pull_lock', 'seoa_auto_update_set', 'seoa_google_verification' ) as $option ) {
	delete_option( $option );
}
delete_site_transient( 'seoa_update_info' );
wp_clear_scheduled_hook( 'seoa_pull' );
wp_clear_scheduled_hook( 'seoa_pull_now' );
