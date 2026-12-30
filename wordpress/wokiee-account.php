<?php
/**
 * Plugin Name: Wokiee Customer Accounts
 * Description: 店面账户、订单、地址簿与物流查询。认证沿用 WordPress 原生会话。
 */

defined( 'ABSPATH' ) || exit;

// 仅接受经 WordPress 会话管理器验证的登录凭据，同时供 REST 和 WooGraphQL 使用。
add_filter( 'determine_current_user', function ( $user_id ) {
	if ( empty( $_SERVER['HTTP_X_WOKIEE_AUTH'] ) ) {
		return $user_id;
	}
	return wp_validate_auth_cookie( rawurldecode( $_SERVER['HTTP_X_WOKIEE_AUTH'] ), 'logged_in' ) ?: 0;
}, 99 );
add_filter( 'rest_authentication_errors', function ( $result ) {
	if ( ! empty( $_SERVER['HTTP_X_WOKIEE_AUTH'] ) ) {
		return get_current_user_id() ? true : new WP_Error( 'expired_session', 'Your session has expired. Please sign in again.', [ 'status' => 401 ] );
	}
	return $result;
}, 90 );
add_filter( 'graphql_cache_is_object_cache_enabled', function ( $enabled ) {
	return empty( $_SERVER['HTTP_X_WOKIEE_AUTH'] ) ? $enabled : false;
} );
// 自定义请求头由同源代理传递，凭据已独立验证，不走浏览器 Cookie 的 nonce 流程。
add_filter( 'graphql_cookie_auth_require_nonce', function ( $required ) {
	if ( ! empty( $_SERVER['HTTP_X_WOKIEE_AUTH'] ) && wp_validate_auth_cookie( rawurldecode( $_SERVER['HTTP_X_WOKIEE_AUTH'] ), 'logged_in' ) ) {
		return false;
	}
	return $required;
} );
add_filter( 'graphql_authentication_errors', function ( $error ) {
	if ( ! empty( $_SERVER['HTTP_X_WOKIEE_AUTH'] ) && ! wp_validate_auth_cookie( rawurldecode( $_SERVER['HTTP_X_WOKIEE_AUTH'] ), 'logged_in' ) ) {
		return new WP_Error( 'expired_session', 'Your session has expired. Please sign in again.' );
	}
	return $error;
} );

final class Wokiee_Account {
	private const ADDRESS_KEY = '_wokiee_address_book';

	public static function boot() {
		register_rest_route( 'wokiee/v1', '/account/(?P<action>[a-z-]+)', [
			'methods' => [ 'GET', 'POST' ],
			'permission_callback' => '__return_true',
			'callback' => [ self::class, 'dispatch' ],
		] );
	}

	private static function fail( $message, $status = 400 ) {
		return new WP_Error( 'account_error', $message, [ 'status' => $status ] );
	}

	private static function text( $data, $key ) {
		return sanitize_text_field( is_scalar( $data[ $key ] ?? null ) ? (string) $data[ $key ] : '' );
	}

	private static function limited( $scope, $limit ) {
		global $wpdb;
		// 数据库原子计数，跨 PHP worker 共享限流状态。
		$bucket = floor( time() / 900 );
		$key = '_wokiee_rate_' . md5( $scope . '|' . ( $_SERVER['REMOTE_ADDR'] ?? '' ) . '|' . $bucket );
		$wpdb->query( $wpdb->prepare(
			"INSERT INTO {$wpdb->options} (option_name,option_value,autoload) VALUES (%s,'1','off')
			ON DUPLICATE KEY UPDATE option_value=CAST(option_value AS UNSIGNED)+1", $key
		) );
		$count = (int) $wpdb->get_var( $wpdb->prepare( "SELECT option_value FROM {$wpdb->options} WHERE option_name=%s", $key ) );
		if ( ! wp_next_scheduled( 'wokiee_account_rate_cleanup' ) ) {
			wp_schedule_single_event( time() + 1800, 'wokiee_account_rate_cleanup' );
		}
		return $count > $limit;
	}

	private static function session( $user, $remember = false ) {
		wp_set_current_user( $user->ID );
		$expiration = time() + ( $remember ? 14 * DAY_IN_SECONDS : 2 * DAY_IN_SECONDS );
		$token = WP_Session_Tokens::get_instance( $user->ID )->create( $expiration );
		return [
			'user' => self::profile(),
			'credential' => rawurlencode( wp_generate_auth_cookie( $user->ID, $expiration, 'logged_in', $token ) ),
			'maxAge' => $expiration - time(),
		];
	}

	private static function profile() {
		$user = wp_get_current_user();
		return [
			'id' => $user->ID, 'email' => $user->user_email,
			'first_name' => $user->first_name, 'last_name' => $user->last_name,
			'display_name' => $user->display_name,
		];
	}

	public static function dispatch( WP_REST_Request $request ) {
		nocache_headers();
		if ( ! function_exists( 'WC' ) ) {
			return self::fail( 'The store is temporarily unavailable.', 503 );
		}
		$action = $request['action'];
		$read = in_array( $action, [ 'session', 'orders', 'addresses', 'countries' ], true );
		if ( $request->get_method() !== ( $read ? 'GET' : 'POST' ) ) {
			return self::fail( 'Method not allowed.', 405 );
		}
		$data = $request->get_json_params() ?: [];
		if ( in_array( $action, [ 'login', 'register', 'forgot-password', 'reset-password', 'verify-email', 'tracking' ], true ) ) {
			$identity = strtolower( self::text( $data, $action === 'reset-password' ? 'login' : 'email' ) );
			if ( $action === 'tracking' && get_current_user_id() && ! $identity ) {
				$identity = 'customer-' . get_current_user_id();
			}
			if ( self::limited( $action . '|' . $identity, $action === 'tracking' ? 30 : 15 ) ) {
				return self::fail( 'Too many attempts. Please try again in 15 minutes.', 429 );
			}
		} elseif ( ! in_array( $action, [ 'session', 'countries' ], true ) && ! get_current_user_id() ) {
			return self::fail( 'Please sign in to continue.', 401 );
		}
		switch ( $action ) {
			case 'session':
				return [ 'user' => get_current_user_id() ? self::profile() : null, 'registration' => 'yes' === get_option( 'woocommerce_enable_myaccount_registration' ) ];
			case 'login':
				$user = wp_authenticate( self::text( $data, 'email' ), is_string( $data['password'] ?? null ) ? $data['password'] : '' );
				if ( is_wp_error( $user ) ) {
					return self::fail( 'The email or password is incorrect.', 401 );
				}
				return self::session( $user, ! empty( $data['remember'] ) );
			case 'register':
				if ( 'yes' !== get_option( 'woocommerce_enable_myaccount_registration' ) ) {
					return self::fail( 'Account registration is currently closed.', 403 );
				}
				$email = self::text( $data, 'email' );
				$password = is_string( $data['password'] ?? null ) ? $data['password'] : '';
				if ( ! is_email( $email ) || strlen( $password ) < 12 || strlen( $password ) > 256 ) {
					return self::fail( 'Enter a valid email and a password of 12 to 256 characters.' );
				}
				$confirmation = is_string( $data['confirm_password'] ?? null ) ? $data['confirm_password'] : '';
				if ( ! hash_equals( $password, $confirmation ) ) {
					return self::fail( 'The passwords do not match.' );
				}
				$id = wc_create_new_customer( $email, '', $password, [
					'first_name' => self::text( $data, 'first_name' ), 'last_name' => self::text( $data, 'last_name' ),
				] );
				if ( is_wp_error( $id ) ) {
					return self::fail( 'An account could not be created with these details. Try signing in or resetting your password.' );
				}
				$user = get_user_by( 'id', $id );
				$token = wp_generate_password( 48, false, false );
				update_user_meta( $id, '_wokiee_email_verification_token', wp_hash( $token ) );
				update_user_meta( $id, '_wokiee_email_verification_expires', time() + DAY_IN_SECONDS );
				$sent = wp_mail(
					$email,
					'Verify your Wokiee account',
					self::verification_message( $token, $user )
				);
				$response = self::session( $user );
				$response['message'] = $sent
					? 'Account created. A verification link has been sent to your email.'
					: 'Account created. We could not send the verification email. Please contact support.';
				$response['verificationSent'] = (bool) $sent;
				return $response;
			case 'logout':
				$cookie = wp_parse_auth_cookie( rawurldecode( $_SERVER['HTTP_X_WOKIEE_AUTH'] ?? '' ), 'logged_in' );
				if ( $cookie ) {
					WP_Session_Tokens::get_instance( get_current_user_id() )->destroy( $cookie['token'] );
				}
				return [ 'success' => true ];
			case 'forgot-password':
				add_filter( 'retrieve_password_message', [ self::class, 'reset_message' ], 10, 4 );
				$result = retrieve_password( self::text( $data, 'email' ) );
				remove_filter( 'retrieve_password_message', [ self::class, 'reset_message' ], 10 );
				if ( is_wp_error( $result ) && in_array( 'retrieve_password_email_failure', $result->get_error_codes(), true ) ) {
					return self::fail( 'Password reset email could not be sent. Please try again later.', 503 );
				}
				return [ 'message' => 'If an account matches this email, a password reset link has been sent.' ];
			case 'reset-password':
				$user = check_password_reset_key( self::text( $data, 'key' ), self::text( $data, 'login' ) );
				if ( is_wp_error( $user ) ) {
					return self::fail( 'This password reset link is invalid or has expired. Request a new link.' );
				}
				$password = is_string( $data['password'] ?? null ) ? $data['password'] : '';
				if ( strlen( $password ) < 12 || strlen( $password ) > 256 ) {
					return self::fail( 'Use a password of 12 to 256 characters.' );
				}
				reset_password( $user, $password );
				WP_Session_Tokens::get_instance( $user->ID )->destroy_all();
				return [ 'message' => 'Your password has been reset. You can now sign in.' ];
			case 'verify-email':
				$login = self::text( $data, 'login' );
				$key = self::text( $data, 'key' );
				$user = $login ? get_user_by( 'login', $login ) : false;
				$stored = $user ? (string) get_user_meta( $user->ID, '_wokiee_email_verification_token', true ) : '';
				$expires = $user ? (int) get_user_meta( $user->ID, '_wokiee_email_verification_expires', true ) : 0;
				if ( ! $user || ! $key || ! $stored || $expires < time() || ! hash_equals( $stored, wp_hash( $key ) ) ) {
					return self::fail( 'This email verification link is invalid or has expired.' );
				}
				delete_user_meta( $user->ID, '_wokiee_email_verification_token' );
				delete_user_meta( $user->ID, '_wokiee_email_verification_expires' );
				update_user_meta( $user->ID, '_wokiee_email_verified', 1 );
				return [ 'message' => 'Your email address has been verified.' ];
			case 'profile':
				return self::save_profile( $data );
			case 'countries':
				return [ 'countries' => WC()->countries->get_countries(), 'states' => WC()->countries->get_states() ];
			case 'addresses':
				return self::book();
			case 'address':
				return self::save_address( $data );
			case 'orders':
				$id = absint( $request->get_param( 'id' ) );
				if ( $id ) {
					$order = wc_get_order( $id );
					if ( ! $order || (int) $order->get_customer_id() !== get_current_user_id() ) {
						return self::fail( 'Order not found.', 404 );
					}
					return [ 'order' => self::order( $order, true ) ];
				}
				$page = max( 1, absint( $request->get_param( 'page' ) ) );
				$results = wc_get_orders( [ 'customer_id' => get_current_user_id(), 'limit' => 10, 'paged' => $page, 'paginate' => true, 'orderby' => 'date', 'order' => 'DESC', 'type' => 'shop_order' ] );
				return [ 'orders' => array_map( [ self::class, 'order' ], $results->orders ), 'pages' => $results->max_num_pages, 'total' => $results->total, 'page' => $page ];
			case 'tracking':
				$id = absint( $data['order'] ?? 0 );
				$order = $id ? wc_get_order( $id ) : false;
				$email = strtolower( self::text( $data, 'email' ) );
				if ( get_current_user_id() && ! $email ) {
					if ( ! $order || (int) $order->get_customer_id() !== get_current_user_id() ) {
						return self::fail( 'We could not find an order matching that order number in your account.', 404 );
					}
				} elseif ( ! $order || ! is_email( $email ) || ! hash_equals( strtolower( $order->get_billing_email() ), $email ) ) {
					return self::fail( 'We could not find an order matching that order number and billing email.', 404 );
				}
				return [ 'order' => self::order( $order ) ];
		}
		return self::fail( 'Not found.', 404 );
	}

	public static function reset_message( $message, $key, $login, $user ) {
		$base = defined( 'WOKIEE_STOREFRONT_URL' ) ? WOKIEE_STOREFRONT_URL : get_option( 'wokiee_storefront_url', 'http://127.0.0.1:4322' );
		$url = add_query_arg( [ 'key' => $key, 'login' => $login ], rtrim( $base, '/' ) . '/account/reset-password' );
		return "A password reset was requested for your Wokiee account.\n\n" . $url . "\n\nIf you did not request this, you can ignore this email.\n";
	}

	private static function verification_message( $token, $user ) {
		$base = defined( 'WOKIEE_STOREFRONT_URL' ) ? WOKIEE_STOREFRONT_URL : get_option( 'wokiee_storefront_url', 'http://127.0.0.1:4322' );
		$url = add_query_arg( [ 'key' => $token, 'login' => $user->user_login ], rtrim( $base, '/' ) . '/account/verify-email' );
		return "Thanks for creating a Wokiee account.\n\nVerify your email address by opening this link:\n" . $url . "\n\nThe account can be used before verification. If you did not create this account, you can ignore this email.\n";
	}

	private static function save_profile( $data ) {
		$user = wp_get_current_user();
		$email = self::text( $data, 'email' );
		$password = is_string( $data['password'] ?? null ) ? $data['password'] : '';
		if ( ! is_email( $email ) || ! self::text( $data, 'display_name' ) ) {
			return self::fail( 'Enter a display name and a valid email.' );
		}
		$current_password = is_string( $data['current_password'] ?? null ) ? $data['current_password'] : '';
		if ( ( $email !== $user->user_email || $password !== '' ) && ! wp_check_password( $current_password, $user->user_pass, $user->ID ) ) {
			return self::fail( 'Enter your current password to change your email or password.' );
		}
		if ( $password !== '' && ( strlen( $password ) < 12 || strlen( $password ) > 256 ) ) {
			return self::fail( 'Use a password of 12 to 256 characters.' );
		}
		$fields = [ 'ID' => $user->ID, 'user_email' => $email ];
		foreach ( [ 'first_name', 'last_name', 'display_name' ] as $field ) {
			$fields[ $field ] = self::text( $data, $field );
		}
		if ( $password !== '' ) {
			$fields['user_pass'] = $password;
		}
		$result = wp_update_user( $fields );
		if ( is_wp_error( $result ) ) {
			return self::fail( 'These account details could not be saved. Please check your email.' );
		}
		clean_user_cache( $user->ID );
		wp_set_current_user( 0 );
		wp_set_current_user( $user->ID );
		if ( $password !== '' ) {
			WP_Session_Tokens::get_instance( $user->ID )->destroy_all();
			return self::session( get_user_by( 'id', $user->ID ) );
		}
		return [ 'user' => self::profile(), 'message' => 'Your profile has been updated.' ];
	}

	private static function book() {
		$book = get_user_meta( get_current_user_id(), self::ADDRESS_KEY, true );
		if ( is_array( $book ) ) {
			return $book;
		}
		$book = [ 'version' => 0, 'addresses' => [], 'billing' => '', 'shipping' => '' ];
		$customer = new WC_Customer( get_current_user_id() );
		foreach ( [ 'billing', 'shipping' ] as $type ) {
			$getter = 'get_' . $type;
			$address = $customer->$getter();
			if ( empty( $address['address_1'] ) ) {
				continue;
			}
			$address['id'] = 'imported-' . $type;
			$address['label'] = ucfirst( $type ) . ' address';
			$book['addresses'][] = $address;
			$book[ $type ] = $address['id'];
		}
		return $book;
	}

	private static function validate_address( $input ) {
		$address = [];
		foreach ( [ 'label', 'first_name', 'last_name', 'company', 'address_1', 'address_2', 'city', 'state', 'postcode', 'country', 'phone' ] as $field ) {
			$address[ $field ] = substr( self::text( $input, $field ), 0, 200 );
		}
		$country = $address['country'];
		if ( ! isset( WC()->countries->get_countries()[ $country ] ) ) {
			return self::fail( 'Select a valid country.' );
		}
		$fields = WC()->countries->get_address_fields( $country, 'billing_' );
		foreach ( $fields as $key => $field ) {
			$key = preg_replace( '/^billing_/', '', $key );
			if ( $key !== 'email' && ! empty( $field['required'] ) && empty( $address[ $key ] ) ) {
				return self::fail( wp_strip_all_tags( $field['label'] ) . ' is required.' );
			}
		}
		$states = WC()->countries->get_states( $country );
		if ( is_array( $states ) && count( $states ) && ! isset( $states[ $address['state'] ] ) ) {
			return self::fail( 'Select a valid state or province.' );
		}
		if ( $address['postcode'] && ! WC_Validation::is_postcode( $address['postcode'], $country ) ) {
			return self::fail( 'Enter a valid postal code.' );
		}
		if ( $address['phone'] && ! WC_Validation::is_phone( $address['phone'] ) ) {
			return self::fail( 'Enter a valid phone number.' );
		}
		$address['postcode'] = wc_format_postcode( $address['postcode'], $country );
		return $address;
	}

	private static function save_address( $data ) {
		global $wpdb;
		$lock = 'wokiee_addresses_' . get_current_blog_id() . '_' . get_current_user_id();
		if ( ! $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s,5)', $lock ) ) ) {
			return self::fail( 'Your addresses are busy. Please try again.', 409 );
		}
		try {
			wp_cache_delete( get_current_user_id(), 'user_meta' );
			$book = self::book();
			if ( ! isset( $data['version'] ) || (int) $data['version'] !== $book['version'] ) {
				return self::fail( 'Your address book changed in another tab. Reload the addresses and try again.', 409 );
			}
			$id = self::text( $data, 'id' );
			$index = array_search( $id, array_column( $book['addresses'], 'id' ), true );
			$operation = self::text( $data, 'operation' );
			if ( $id && $index === false ) {
				return self::fail( 'Address not found.', 404 );
			}
			if ( $operation === 'save' ) {
				$address = self::validate_address( $data );
				if ( is_wp_error( $address ) ) {
					return $address;
				}
				if ( ! $id && count( $book['addresses'] ) >= 30 ) {
					return self::fail( 'You can save up to 30 addresses.' );
				}
				$id = $id ?: wp_generate_uuid4();
				$address['id'] = $id;
				if ( $index === false ) {
					$book['addresses'][] = $address;
				} else {
					$book['addresses'][ $index ] = $address;
				}
				foreach ( [ 'billing', 'shipping' ] as $type ) {
					if ( ! $book[ $type ] || ! empty( $data[ 'default_' . $type ] ) ) {
						$book[ $type ] = $id;
					}
				}
			} elseif ( $operation === 'delete' && $index !== false ) {
				array_splice( $book['addresses'], $index, 1 );
				foreach ( [ 'billing', 'shipping' ] as $type ) {
					if ( $book[ $type ] === $id ) {
						$book[ $type ] = $book['addresses'][0]['id'] ?? '';
					}
				}
			} elseif ( $operation === 'default' && $index !== false && in_array( $data['type'] ?? '', [ 'billing', 'shipping' ], true ) ) {
				$book[ $data['type'] ] = $id;
			} else {
				return self::fail( 'Invalid address operation.' );
			}
			++$book['version'];
			$wpdb->query( 'START TRANSACTION' );
			$customer = new WC_Customer( get_current_user_id() );
			foreach ( [ 'billing', 'shipping' ] as $type ) {
				$index = array_search( $book[ $type ], array_column( $book['addresses'], 'id' ), true );
				$address = $index === false ? [] : $book['addresses'][ $index ];
				foreach ( [ 'first_name', 'last_name', 'company', 'address_1', 'address_2', 'city', 'state', 'postcode', 'country', 'phone' ] as $field ) {
					$setter = "set_{$type}_{$field}";
					if ( is_callable( [ $customer, $setter ] ) ) {
						$customer->$setter( $address[ $field ] ?? '' );
					}
				}
			}
			$customer->save();
			if ( ! update_user_meta( get_current_user_id(), self::ADDRESS_KEY, $book ) ) {
				throw new RuntimeException( 'Address book write failed.' );
			}
			$wpdb->query( 'COMMIT' );
			return $book;
		} catch ( Throwable $error ) {
			$wpdb->query( 'ROLLBACK' );
			clean_user_cache( get_current_user_id() );
			error_log( 'Wokiee address save: ' . $error->getMessage() );
			return self::fail( 'Your address could not be saved. Please try again.', 500 );
		} finally {
			$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock ) );
		}
	}

	public static function order( $order, $detail = false ) {
		$tracking = [];
		foreach ( (array) $order->get_meta( '_wc_shipment_tracking_items' ) as $item ) {
			$tracking[] = [
				'carrier' => sanitize_text_field( $item['custom_tracking_provider'] ?? $item['tracking_provider'] ?? '' ),
				'number' => sanitize_text_field( $item['tracking_number'] ?? '' ),
				'url' => esc_url_raw( $item['custom_tracking_link'] ?? '', [ 'http', 'https' ] ),
			];
		}
		if ( $order->get_meta( '_wokiee_tracking_number' ) ) {
			$tracking[] = [
				'carrier' => $order->get_meta( '_wokiee_tracking_carrier' ),
				'number' => $order->get_meta( '_wokiee_tracking_number' ),
				'url' => esc_url_raw( $order->get_meta( '_wokiee_tracking_url' ), [ 'http', 'https' ] ),
			];
		}
		$result = [
			'id' => $order->get_id(), 'number' => $order->get_order_number(),
			'date' => $order->get_date_created() ? $order->get_date_created()->date( 'Y-m-d' ) : '',
			'status' => wc_get_order_status_name( $order->get_status() ),
			'statusKey' => $order->get_status(), 'currency' => $order->get_currency(),
			'total' => $order->get_total(), 'tracking' => $tracking,
		];
		if ( $detail ) {
			$result['items'] = [];
			foreach ( $order->get_items() as $item ) {
				$product = $item->get_product();
				$result['items'][] = [
					'name' => $item->get_name(), 'quantity' => $item->get_quantity(), 'total' => $item->get_total(),
					'image' => $product ? wp_get_attachment_image_url( $product->get_image_id(), 'woocommerce_thumbnail' ) : '',
					'options' => wp_strip_all_tags( wc_display_item_meta( $item, [ 'echo' => false, 'separator' => ', ' ] ) ),
				];
			}
			$result['totals'] = array_values( array_map( function ( $row ) {
				return [ 'label' => wp_strip_all_tags( $row['label'] ), 'value' => html_entity_decode( wp_strip_all_tags( $row['value'] ), ENT_QUOTES, 'UTF-8' ) ];
			}, $order->get_order_item_totals() ) );
			$result['billing'] = $order->get_address( 'billing' );
			$result['shipping'] = $order->get_address( 'shipping' );
			$result['payment'] = $order->get_payment_method_title();
		}
		return $result;
	}
}
add_action( 'rest_api_init', [ Wokiee_Account::class, 'boot' ] );
add_action( 'wokiee_account_rate_cleanup', function () {
	global $wpdb;
	$wpdb->query( "DELETE FROM {$wpdb->options} WHERE option_name LIKE '\\_wokiee\\_rate\\_%'" );
} );

add_action( 'woocommerce_admin_order_data_after_order_details', function ( $order ) {
	echo '<div class="order_data_column" style="width:100%;clear:both"><h3>Storefront tracking</h3>';
	wp_nonce_field( 'wokiee_tracking', 'wokiee_tracking_nonce' );
	foreach ( [ 'carrier' => 'Carrier', 'number' => 'Tracking number', 'url' => 'Tracking URL (https://...)' ] as $key => $label ) {
		woocommerce_wp_text_input( [ 'id' => '_wokiee_tracking_' . $key, 'label' => $label, 'value' => $order->get_meta( '_wokiee_tracking_' . $key ) ] );
	}
	echo '</div>';
} );
add_action( 'woocommerce_process_shop_order_meta', function ( $id ) {
	if ( ! current_user_can( 'edit_shop_order', $id ) || ! wp_verify_nonce( sanitize_text_field( wp_unslash( $_POST['wokiee_tracking_nonce'] ?? '' ) ), 'wokiee_tracking' ) ) {
		return;
	}
	$order = wc_get_order( $id );
	foreach ( [ 'carrier', 'number', 'url' ] as $key ) {
		$value = sanitize_text_field( wp_unslash( $_POST[ '_wokiee_tracking_' . $key ] ?? '' ) );
		$order->update_meta_data( '_wokiee_tracking_' . $key, $key === 'url' ? esc_url_raw( $value, [ 'http', 'https' ] ) : $value );
	}
	$order->save();
} );
