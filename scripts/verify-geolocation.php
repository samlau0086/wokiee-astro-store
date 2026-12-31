<?php
// 验证内网定位不触发外部服务，测试只读取 WordPress 配置。
$wordpress_path = getenv( 'WORDPRESS_PATH' );
if ( ! $wordpress_path || ! is_file( $wordpress_path . '/wp-load.php' ) ) {
	throw new RuntimeException( '请设置 WORDPRESS_PATH。' );
}
require $wordpress_path . '/wp-load.php';

function verify_geolocation_check( $condition, $message ) {
	if ( ! $condition ) {
		throw new RuntimeException( $message );
	}
}

$external_requests = 0;
add_filter( 'pre_http_request', function ( $result, $args, $url ) use ( &$external_requests ) {
	$external_requests++;
	return new WP_Error( 'test_external_request', '测试拦截外部请求。' );
}, 10, 3 );
$country = wc_get_base_location()['country'];
foreach ( [ '', '127.0.0.1', '192.168.50.50', '10.0.0.1', '172.16.0.1', '::1', 'fd00::1' ] as $ip_address ) {
	$location = WC_Geolocation::geolocate_ip( $ip_address, true, true );
	verify_geolocation_check( $location['country'] === $country, '内网定位应采用商店默认国家。' );
}
verify_geolocation_check( 0 === $external_requests, '内网定位触发了外部请求。' );
echo "PASS 内网、回环及空 IP 使用商店默认国家，未触发外部请求\n";

foreach ( [ '8.8.8.8', '2606:4700:4700::1111' ] as $ip_address ) {
	$location = [ 'country' => '', 'state' => '', 'city' => '', 'postcode' => '' ];
	verify_geolocation_check( apply_filters( 'woocommerce_get_geolocation', $location, $ip_address ) === $location, '公网定位结果发生变化。' );
}
$location = [ 'country' => 'FR', 'state' => 'IDF', 'city' => 'Paris', 'postcode' => '75001' ];
verify_geolocation_check( apply_filters( 'woocommerce_get_geolocation', $location, '127.0.0.1' ) === $location, '已有定位结果被覆盖。' );
echo "PASS 公网 IP 继续原有定位流程，已有国家及地址信息保留\n";
