<?php
/**
 * Plugin Name: wp-test-kit test environment
 * Description: Local-only safety settings for the wp-env test site (a copy of production). Copied into env/mu-plugins/ by wp-test-kit, never shipped.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

// A production plugin set can need ~200 MB; the wp-env CLI container allows 128 MB.
// Mu-plugins load before plugins, so this also applies to WP-CLI.
if ( -1 !== (int) ini_get( 'memory_limit' ) && wp_convert_hr_to_bytes( ini_get( 'memory_limit' ) ) < 1024 * MB_IN_BYTES ) {
	ini_set( 'memory_limit', '1024M' ); // phpcs:ignore WordPress.PHP.IniSet.memory_limit_Disallowed
}

// Never send mail from the test site (the database is a copy of production).
// Each mail is written to env/logs/mail/<time>-<random>.json instead (when
// that folder exists), for tests to read: { to, subject, message, headers,
// attachments, time }; attachments as [ { name, size, type } ] (the files
// themselves aren't kept: plugins often delete them right after sending).
add_filter(
	'pre_wp_mail',
	function ( $short_circuit, $atts ) {
		if ( defined( 'WP_DEBUG_LOG' ) && is_string( WP_DEBUG_LOG ) && is_dir( dirname( WP_DEBUG_LOG ) . '/mail' ) ) {
			$mail = array(
				'to'          => array_map( 'trim', array_values( (array) ( is_string( $atts['to'] ) ? explode( ',', $atts['to'] ) : $atts['to'] ) ) ),
				'subject'     => (string) $atts['subject'],
				'message'     => (string) $atts['message'],
				'headers'     => $atts['headers'],
				'attachments' => array_values(
					array_map(
						function ( $file ) {
							return array(
								'name' => basename( $file ),
								'size' => is_file( $file ) ? filesize( $file ) : null,
								'type' => is_file( $file ) ? wp_check_filetype( $file )['type'] : null,
							);
						},
						array_filter( (array) ( is_string( $atts['attachments'] ?? '' ) ? explode( "\n", str_replace( "\r\n", "\n", $atts['attachments'] ?? '' ) ) : $atts['attachments'] ) )
					)
				),
				'time'        => microtime( true ),
			);
			$file = sprintf( '%s/mail/%.4f-%s.json', dirname( WP_DEBUG_LOG ), $mail['time'], wp_generate_password( 6, false ) );
			file_put_contents( $file, wp_json_encode( $mail, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions
		}
		return true;
	},
	10,
	2
);

// Keep Action Scheduler (WooCommerce, payment plugins, feeds…) from running queued production jobs.
add_filter( 'action_scheduler_queue_runner_concurrent_batches', '__return_zero' );
add_filter( 'action_scheduler_allow_async_request_runner', '__return_false' );

// Browser tests send X-Test-Id: PHP messages of those requests go to
// env/logs/requests/<id>.log, so tests running in parallel can tell theirs apart.
// (Messages raised before mu-plugins load still go to debug.log only.)
if ( isset( $_SERVER['HTTP_X_TEST_ID'] ) && defined( 'WP_DEBUG_LOG' ) && is_string( WP_DEBUG_LOG ) ) {
	$wp_test_kit_id = (string) $_SERVER['HTTP_X_TEST_ID']; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	if ( preg_match( '/^[A-Za-z0-9_-]{1,100}$/', $wp_test_kit_id ) && is_dir( dirname( WP_DEBUG_LOG ) . '/requests' ) ) {
		ini_set( 'error_log', dirname( WP_DEBUG_LOG ) . '/requests/' . $wp_test_kit_id . '.log' ); // phpcs:ignore WordPress.PHP.IniSet
	}
}
