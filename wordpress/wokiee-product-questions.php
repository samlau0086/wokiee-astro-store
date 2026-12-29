<?php
/**
 * Plugin Name: Wokiee Product Questions
 */

defined('ABSPATH') || exit;

add_action('init', function () {
    register_post_type('wokiee_question', array(
        'public' => false,
        'show_ui' => false,
        'supports' => array('title', 'editor'),
    ));
});

add_action('rest_api_init', function () {
    register_rest_route('wokiee/v1', '/questions', array(
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => 'wokiee_submit_question',
    ));
});

function wokiee_submit_question($request) {
    $data = $request->get_json_params();
    if (!is_array($data)) {
        return new WP_Error('invalid', 'Invalid request.', array('status' => 400));
    }
    foreach (array('name', 'email', 'phone', 'question', 'website') as $field) {
        if (isset($data[$field]) && !is_string($data[$field])) {
            return new WP_Error('invalid', 'Invalid request.', array('status' => 400));
        }
    }
    if (!empty($data['website'])) {
        return new WP_REST_Response(array('success' => true), 200);
    }
    $name = sanitize_text_field($data['name'] ?? '');
    $email = sanitize_email($data['email'] ?? '');
    $phone = sanitize_text_field($data['phone'] ?? '');
    $question = sanitize_textarea_field($data['question'] ?? '');
    $product_id = filter_var($data['productId'] ?? 0, FILTER_VALIDATE_INT, array('options' => array('min_range' => 0)));
    $category_id = filter_var($data['categoryId'] ?? 0, FILTER_VALIDATE_INT, array('options' => array('min_range' => 0)));
    if ($product_id === false || $category_id === false || (!$product_id && !$category_id) || ($product_id && $category_id)) {
        return new WP_Error('invalid', 'Please check your details and try again.', array('status' => 400));
    }
    $product = $product_id && function_exists('wc_get_product') ? wc_get_product($product_id) : false;
    $category = $category_id ? get_term($category_id, 'product_cat') : null;
    $valid_context = $category_id
        ? $category && !is_wp_error($category)
        : $product && get_post_status($product_id) === 'publish' && $product->is_visible();
    if (!$name || strlen($name) > 200 || !is_email($email) || strlen($email) > 254 ||
        strlen($phone) > 100 || !$question || strlen($question) > 10000 ||
        !$valid_context) {
        return new WP_Error('invalid', 'Please check your details and try again.', array('status' => 400));
    }
    $rate_key = 'wokiee_question_' . hash_hmac('sha256', strtolower($email), wp_salt('auth'));
    if (get_transient($rate_key)) {
        return new WP_Error('rate_limit', 'Please wait a minute before sending another question.', array('status' => 429));
    }
    $id = wp_insert_post(array(
        'post_type' => 'wokiee_question',
        'post_status' => 'private',
        'post_title' => $category_id ? $category->name : $product->get_name(),
        'post_content' => $question,
    ), true);
    if (is_wp_error($id)) {
        return new WP_Error('save_failed', 'Unable to send your question. Please try again.', array('status' => 500));
    }
    update_post_meta($id, '_wq_name', $name);
    update_post_meta($id, '_wq_email', $email);
    update_post_meta($id, '_wq_phone', $phone);
    if ($category_id) {
        update_post_meta($id, '_wq_category_id', $category_id);
    } else {
        update_post_meta($id, '_wq_product_id', $product_id);
    }
    update_post_meta($id, '_wq_status', 'open');
    set_transient($rate_key, 1, MINUTE_IN_SECONDS);
    return new WP_REST_Response(array('success' => true), 201);
}

add_action('admin_menu', function () {
    add_submenu_page('woocommerce', 'Product Questions', 'Product Questions', 'manage_woocommerce', 'wokiee-questions', 'wokiee_questions_admin');
});

// 旧商品工单继续通过原有元数据识别，类目工单使用独立关联。
function wokiee_question_context($id) {
    $category_id = absint(get_post_meta($id, '_wq_category_id', true));
    if ($category_id) {
        $url = get_edit_term_link($category_id, 'product_cat');
        return array('label' => 'Category', 'edit_url' => is_string($url) ? $url : '');
    }
    $product_id = absint(get_post_meta($id, '_wq_product_id', true));
    return array('label' => 'Product', 'edit_url' => get_edit_post_link($product_id, 'raw') ?: '');
}

function wokiee_question_delete_form($id) {
    echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '" onsubmit="return window.confirm(\'Permanently delete this question and its reply history?\');">';
    wp_nonce_field('wokiee_question_' . $id);
    echo '<input type="hidden" name="action" value="wokiee_question_action"><input type="hidden" name="question_id" value="' . esc_attr($id) . '"><input type="hidden" name="question_action" value="delete">';
    echo '<button type="submit" class="button-link-delete">Delete permanently</button></form>';
}

add_action('admin_post_wokiee_question_action', function () {
    if (!current_user_can('manage_woocommerce')) {
        wp_die('Access denied.', '', array('response' => 403));
    }
    $id = absint($_POST['question_id'] ?? 0);
    check_admin_referer('wokiee_question_' . $id);
    $post = get_post($id);
    if (!$post || $post->post_type !== 'wokiee_question') {
        wp_die('Question not found.', '', array('response' => 404));
    }
    $action = sanitize_key($_POST['question_action'] ?? '');
    $result = 'updated';
    if ($action === 'delete') {
        $lock = 'wq_reply_lock_' . $id;
        if (!add_option($lock, time(), '', false)) {
            wp_die('A reply is being processed. Please try deleting this question again shortly.', '', array('response' => 409));
        }
        try {
            if (wp_delete_post($id, true)) {
                delete_transient('wq_failed_' . get_current_user_id() . '_' . $id);
                $result = 'deleted';
            } else {
                $result = 'delete_failed';
            }
        } finally {
            delete_option($lock);
        }
    } elseif ($action === 'status') {
        $status = sanitize_key($_POST['status'] ?? '');
        if (!in_array($status, array('open', 'closed'), true)) {
            wp_die('Invalid status.', '', array('response' => 400));
        }
        update_post_meta($id, '_wq_status', $status);
    } elseif ($action === 'reply') {
        $reply = sanitize_textarea_field(wp_unslash($_POST['reply'] ?? ''));
        if (!$reply || strlen($reply) > 10000) {
            wp_die('A reply of up to 10000 characters is required.', '', array('response' => 400));
        }
        $lock = 'wq_reply_lock_' . $id;
        if (!add_option($lock, time(), '', false)) {
            wp_die('A reply is already being processed. Please check the history before trying again.', '', array('response' => 409));
        }
        try {
            // 等待锁期间问题可能已被另一请求删除。
            $post = get_post($id);
            if (!$post || $post->post_type !== 'wokiee_question') {
                $result = 'deleted';
            } else {
                $email = get_post_meta($id, '_wq_email', true);
                $subject = sprintf('[%s] Re: %s', wp_specialchars_decode(get_bloginfo('name'), ENT_QUOTES), $post->post_title);
                $context = wokiee_question_context($id);
                $message = $reply . "\n\n---\n" . $context['label'] . ': ' . $post->post_title . "\nOriginal question:\n" . $post->post_content;
                if (wp_mail($email, $subject, $message)) {
                    add_post_meta($id, '_wq_reply', array('message' => $reply, 'user' => get_current_user_id(), 'time' => current_time('mysql')));
                    delete_transient('wq_failed_' . get_current_user_id() . '_' . $id);
                    $result = 'sent';
                } else {
                    set_transient('wq_failed_' . get_current_user_id() . '_' . $id, $reply, HOUR_IN_SECONDS);
                    $result = 'failed';
                }
            }
        } finally {
            delete_option($lock);
        }
    } else {
        wp_die('Invalid action.', '', array('response' => 400));
    }
    wp_safe_redirect(admin_url('admin.php?page=wokiee-questions' . ($result === 'deleted' ? '' : '&id=' . $id) . '&result=' . $result));
    exit;
});

function wokiee_questions_admin() {
    if (!current_user_can('manage_woocommerce')) {
        wp_die('Access denied.');
    }
    $id = absint($_GET['id'] ?? 0);
    $post = $id ? get_post($id) : null;
    echo '<div class="wrap"><h1>Product Questions</h1>';
    if (($_GET['result'] ?? '') === 'deleted') {
        echo '<div class="notice notice-success"><p>Question and reply history deleted.</p></div>';
    }
    if ($id && (!$post || $post->post_type !== 'wokiee_question')) {
        echo '<p>Question not found.</p></div>';
        return;
    }
    if ($post) {
        $result = sanitize_key($_GET['result'] ?? '');
        if (in_array($result, array('sent', 'failed', 'updated', 'delete_failed'), true)) {
            $notices = array('sent' => 'Reply sent to the mail service.', 'failed' => 'Email could not be sent. Your reply is preserved below.', 'updated' => 'Status updated.', 'delete_failed' => 'Unable to delete this question. Please try again.');
            echo '<div class="notice notice-' . (in_array($result, array('failed', 'delete_failed'), true) ? 'error' : 'success') . '"><p>' . esc_html($notices[$result]) . '</p></div>';
        }
        $status = get_post_meta($id, '_wq_status', true) === 'closed' ? 'closed' : 'open';
        $context = wokiee_question_context($id);
        echo '<p><a href="' . esc_url(admin_url('admin.php?page=wokiee-questions')) . '">&larr; All questions</a></p>';
        echo '<h2>' . esc_html($post->post_title) . ' <small>#' . esc_html($id) . '</small></h2>';
        echo '<p><strong>' . esc_html($context['label']) . ':</strong> ';
        if ($context['edit_url']) {
            echo '<a href="' . esc_url($context['edit_url']) . '">' . esc_html($post->post_title) . '</a>';
        } else {
            echo esc_html($post->post_title);
        }
        echo '</p>';
        foreach (array('name' => 'Name', 'email' => 'Email', 'phone' => 'Phone') as $key => $label) {
            echo '<p><strong>' . esc_html($label) . ':</strong> ' . esc_html(get_post_meta($id, '_wq_' . $key, true)) . '</p>';
        }
        echo '<p><strong>Received:</strong> ' . esc_html($post->post_date) . '</p><h3>Original question</h3><div>' . nl2br(esc_html($post->post_content)) . '</div>';
        echo '<h3>Reply history</h3>';
        $replies = get_post_meta($id, '_wq_reply', false);
        if (!$replies) echo '<p>No replies yet.</p>';
        foreach ($replies as $reply) {
            $user = get_userdata($reply['user']);
            echo '<p><strong>' . esc_html($reply['time']) . ' · ' . esc_html($user ? $user->display_name : 'User') . '</strong><br>' . nl2br(esc_html($reply['message'])) . '</p>';
        }
        $failed = get_transient('wq_failed_' . get_current_user_id() . '_' . $id);
        echo '<h3>Reply by email</h3><form method="post" action="' . esc_url(admin_url('admin-post.php')) . '">';
        wp_nonce_field('wokiee_question_' . $id);
        echo '<input type="hidden" name="action" value="wokiee_question_action"><input type="hidden" name="question_id" value="' . esc_attr($id) . '"><input type="hidden" name="question_action" value="reply"><textarea name="reply" rows="8" maxlength="10000" required class="large-text">' . esc_textarea($failed ?: '') . '</textarea>';
        submit_button('Send reply');
        echo '</form><h3>Status</h3><form method="post" action="' . esc_url(admin_url('admin-post.php')) . '">';
        wp_nonce_field('wokiee_question_' . $id);
        echo '<input type="hidden" name="action" value="wokiee_question_action"><input type="hidden" name="question_id" value="' . esc_attr($id) . '"><input type="hidden" name="question_action" value="status"><select name="status"><option value="open"' . selected($status, 'open', false) . '>Open</option><option value="closed"' . selected($status, 'closed', false) . '>Closed</option></select> ';
        submit_button('Update status', 'secondary', 'submit', false);
        echo '</form><h3>Delete question</h3>';
        wokiee_question_delete_form($id);
        echo '</div>';
        return;
    }
    $page = max(1, absint($_GET['paged'] ?? 1));
    $filter = sanitize_key($_GET['status'] ?? '');
    $args = array('post_type' => 'wokiee_question', 'post_status' => 'private', 'posts_per_page' => 20, 'paged' => $page);
    if (in_array($filter, array('open', 'closed'), true)) $args['meta_query'] = array(array('key' => '_wq_status', 'value' => $filter));
    $query = new WP_Query($args);
    echo '<p><a href="' . esc_url(admin_url('admin.php?page=wokiee-questions')) . '">All</a> | <a href="' . esc_url(admin_url('admin.php?page=wokiee-questions&status=open')) . '">Open</a> | <a href="' . esc_url(admin_url('admin.php?page=wokiee-questions&status=closed')) . '">Closed</a></p><table class="widefat striped"><thead><tr><th>Product / Category</th><th>Name</th><th>Status</th><th>Received</th><th>Actions</th></tr></thead><tbody>';
    foreach ($query->posts as $item) {
        $url = admin_url('admin.php?page=wokiee-questions&id=' . $item->ID);
        $context = wokiee_question_context($item->ID);
        echo '<tr><td>' . esc_html($context['label']) . ': <a href="' . esc_url($url) . '">' . esc_html($item->post_title) . ' (#' . esc_html($item->ID) . ')</a></td><td>' . esc_html(get_post_meta($item->ID, '_wq_name', true)) . '</td><td>' . esc_html(ucfirst(get_post_meta($item->ID, '_wq_status', true))) . '</td><td>' . esc_html($item->post_date) . '</td><td>';
        wokiee_question_delete_form($item->ID);
        echo '</td></tr>';
    }
    if (!$query->posts) echo '<tr><td colspan="5">No questions found.</td></tr>';
    echo '</tbody></table>';
    echo wp_kses_post(paginate_links(array('base' => add_query_arg(array('paged' => '%#%', 'status' => $filter), admin_url('admin.php?page=wokiee-questions')), 'format' => '', 'current' => $page, 'total' => $query->max_num_pages)));
    echo '</div>';
}
