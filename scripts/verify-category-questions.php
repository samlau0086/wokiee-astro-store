<?php
// 使用临时类目、商品和工单验证真实后端，邮件通过钩子拦截，结束后清理。
$wordpress_path = getenv( 'WORDPRESS_PATH' );
if ( ! $wordpress_path || ! is_file( $wordpress_path . '/wp-load.php' ) ) {
	throw new RuntimeException( '请设置 WORDPRESS_PATH。' );
}
require $wordpress_path . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/template.php';

function verify_question_check( $condition, $message ) {
	if ( ! $condition ) {
		throw new RuntimeException( $message );
	}
}
function verify_question_submit( $data ) {
	$request = new WP_REST_Request( 'POST', '/wokiee/v1/questions' );
	$request->set_header( 'Content-Type', 'application/json' );
	$request->set_body( wp_json_encode( $data ) );
	return rest_do_request( $request );
}
function verify_question_action( $id, $action, $extra = [] ) {
	$_POST = array_merge( [
		'question_id' => $id,
		'question_action' => $action,
		'_wpnonce' => wp_create_nonce( 'wokiee_question_' . $id ),
	], $extra );
	$_REQUEST = $_POST;
	try {
		do_action( 'admin_post_wokiee_question_action' );
		throw new RuntimeException( '未触发后台操作跳转。' );
	} catch ( RuntimeException $error ) {
		if ( $error->getMessage() !== 'verification_redirect' ) {
			throw $error;
		}
	}
}
$term_id = 0;
$product_id = 0;
$question_ids = [];
$email = 'faq-test-' . wp_generate_uuid4() . '@example.com';
$rate_key = 'wokiee_question_' . hash_hmac( 'sha256', strtolower( $email ), wp_salt( 'auth' ) );
$mail_sent = true;
$mail = [];
$capture_mail = function ( $result, $attributes ) use ( &$mail_sent, &$mail ) {
	$mail = $attributes;
	return $mail_sent;
};
$redirect = '';
$capture_redirect = function ( $location ) use ( &$redirect ) {
	$redirect = $location;
	throw new RuntimeException( 'verification_redirect' );
};
add_filter( 'pre_wp_mail', $capture_mail, 10, 2 );
add_filter( 'wp_redirect', $capture_redirect );
try {
	$admins = get_users( [ 'role' => 'administrator', 'number' => 1 ] );
	verify_question_check( ! empty( $admins ), '需要一个已有管理员账号来验证后台操作。' );
	wp_set_current_user( $admins[0]->ID );
	$term = wp_insert_term( 'Question verification ' . wp_generate_uuid4(), 'product_cat' );
	verify_question_check( ! is_wp_error( $term ), '临时类目创建失败。' );
	$term_id = $term['term_id'];
	$product = new WC_Product_Simple();
	$product->set_name( 'Question verification product' );
	$product->set_status( 'publish' );
	$product->set_regular_price( '10' );
	$product_id = $product->save();
	$input = [ 'name' => 'FAQ test', 'email' => $email, 'question' => 'Original category question?', 'categoryId' => $term_id ];
	foreach ( [
		[ 'categoryId' => 999999999 ],
		[ 'categoryId' => [ $term_id ] ],
		[ 'productId' => $product_id ],
	] as $invalid ) {
		verify_question_check( verify_question_submit( array_merge( $input, $invalid ) )->get_status() === 400, '无效或混合关联应被拒绝。' );
	}
	$response = verify_question_submit( $input );
	verify_question_check( $response->get_status() === 201, '类目提问提交失败。' );
	$question_ids = get_posts( [ 'post_type' => 'wokiee_question', 'post_status' => 'private', 'fields' => 'ids', 'meta_key' => '_wq_email', 'meta_value' => $email ] );
	verify_question_check( count( $question_ids ) === 1, '类目工单未保存。' );
	$id = $question_ids[0];
	verify_question_check( (int) get_post_meta( $id, '_wq_category_id', true ) === $term_id, '类目关联不正确。' );
	verify_question_check( verify_question_submit( $input )->get_status() === 429, '提交限流失效。' );
	$_GET = [ 'id' => $id ];
	ob_start();
	wokiee_questions_admin();
	$html = ob_get_clean();
	verify_question_check( str_contains( $html, '<strong>Category:</strong>' ) && str_contains( $html, 'Reply by email' ), '后台类目展示或回复表单缺失。' );
	verify_question_check( str_contains( $html, 'value="delete"' ) && str_contains( $html, 'window.confirm(' ), '详情页删除入口或确认缺失。' );
	$_GET = [];
	ob_start();
	wokiee_questions_admin();
	$list_html = ob_get_clean();
	verify_question_check( str_contains( $list_html, '<th>Actions</th>' ) && str_contains( $list_html, 'Delete permanently' ), '列表删除入口缺失。' );
	$mail_sent = false;
	verify_question_action( $id, 'reply', [ 'reply' => 'Draft answer' ] );
	verify_question_check( get_transient( 'wq_failed_' . get_current_user_id() . '_' . $id ) === 'Draft answer', '失败回复草稿未保留。' );
	verify_question_check( ! get_post_meta( $id, '_wq_reply', false ), '失败回复不能写入成功历史。' );
	$mail_sent = true;
	verify_question_action( $id, 'reply', [ 'reply' => 'Category answer' ] );
	verify_question_check( $mail['to'] === $email && str_contains( $mail['message'], 'Category: ' ) && str_contains( $mail['message'], $input['question'] ), '回复邮件缺少正确收件人、类目或原问题。' );
	verify_question_check( count( get_post_meta( $id, '_wq_reply', false ) ) === 1, '回复历史未保存。' );
	verify_question_check( ! get_transient( 'wq_failed_' . get_current_user_id() . '_' . $id ), '成功后草稿未清理。' );
	verify_question_action( $id, 'status', [ 'status' => 'closed' ] );
	verify_question_check( get_post_meta( $id, '_wq_status', true ) === 'closed', '关闭工单失败。' );
	delete_transient( $rate_key );
	unset( $input['categoryId'] );
	$input['productId'] = $product_id;
	verify_question_check( verify_question_submit( $input )->get_status() === 201, '原商品提问回归失败。' );
	$question_ids = get_posts( [ 'post_type' => 'wokiee_question', 'post_status' => 'private', 'fields' => 'ids', 'meta_key' => '_wq_email', 'meta_value' => $email ] );
	$product_questions = array_values( array_filter( $question_ids, fn ( $item ) => (int) get_post_meta( $item, '_wq_product_id', true ) === $product_id ) );
	verify_question_check( count( $product_questions ) === 1, '商品关联不正确。' );
	verify_question_action( $product_questions[0], 'reply', [ 'reply' => 'Product answer' ] );
	verify_question_check( str_contains( $mail['message'], 'Product: ' ), '原商品回复格式回归失败。' );
	$admin_id = get_current_user_id();
	$block_die = fn () => function () { throw new RuntimeException( 'verification_denied' ); };
	add_filter( 'wp_die_handler', $block_die );
	try {
		foreach ( [ 'permission', 'nonce', 'wrong_type', 'reply_lock' ] as $case ) {
			if ( $case === 'permission' ) wp_set_current_user( 0 );
			if ( $case === 'reply_lock' ) add_option( 'wq_reply_lock_' . $id, time(), '', false );
			try {
				verify_question_action( $case === 'wrong_type' ? $product_id : $id, 'delete', $case === 'nonce' ? [ '_wpnonce' => 'invalid' ] : [] );
				throw new RuntimeException( '删除校验未拦截 ' . $case );
			} catch ( RuntimeException $error ) {
				if ( $error->getMessage() !== 'verification_denied' ) throw $error;
			} finally {
				wp_set_current_user( $admin_id );
				if ( $case === 'reply_lock' ) delete_option( 'wq_reply_lock_' . $id );
			}
			verify_question_check( get_post( $id ) && get_post( $product_id ), '拦截请求误删数据。' );
		}
	} finally {
		remove_filter( 'wp_die_handler', $block_die );
	}
	$block_delete = fn ( $delete, $post ) => $post->ID === $id ? false : $delete;
	add_filter( 'pre_delete_post', $block_delete, 10, 2 );
	try {
		verify_question_action( $id, 'delete' );
		verify_question_check( get_post( $id ) && str_contains( $redirect, 'result=delete_failed' ), '删除失败处理错误。' );
	} finally {
		remove_filter( 'pre_delete_post', $block_delete );
	}
	set_transient( 'wq_failed_' . $admin_id . '_' . $id, 'Delete test draft', HOUR_IN_SECONDS );
	foreach ( $question_ids as $question_id ) {
		verify_question_action( $question_id, 'delete' );
		verify_question_check( ! get_post( $question_id ) && ! get_post_meta( $question_id ), '问题或回复历史未清理。' );
		verify_question_check( ! get_option( 'wq_reply_lock_' . $question_id ), '删除锁未释放。' );
		verify_question_check( str_contains( $redirect, 'result=deleted' ) && ! str_contains( $redirect, '&id=' ), '删除后应返回问题列表。' );
	}
	verify_question_check( ! get_transient( 'wq_failed_' . $admin_id . '_' . $id ), '删除后草稿未清理。' );
	$_GET = [ 'result' => 'deleted' ];
	ob_start();
	wokiee_questions_admin();
	$html = ob_get_clean();
	verify_question_check( str_contains( $html, 'Question and reply history deleted.' ), '删除成功提示缺失。' );
	echo 'PASS 类目与商品提问、邮件回复、状态及删除；权限、nonce、对象校验、回复锁、失败处理和删除清理。邮件已拦截。' . PHP_EOL;
} finally {
	$question_ids = get_posts( [ 'post_type' => 'wokiee_question', 'post_status' => 'private', 'fields' => 'ids', 'meta_key' => '_wq_email', 'meta_value' => $email ] );
	foreach ( $question_ids as $id ) {
		delete_transient( 'wq_failed_' . get_current_user_id() . '_' . $id );
		delete_option( 'wq_reply_lock_' . $id );
		wp_delete_post( $id, true );
	}
	if ( $term_id ) wp_delete_term( $term_id, 'product_cat' );
	if ( $product_id ) wp_delete_post( $product_id, true );
	delete_transient( $rate_key );
	remove_filter( 'pre_wp_mail', $capture_mail );
	remove_filter( 'wp_redirect', $capture_redirect );
}
