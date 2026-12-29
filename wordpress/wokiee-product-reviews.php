<?php
/**
 * Plugin Name: Wokiee Product Reviews
 */
defined('ABSPATH') || exit;

add_action('init', function () {
    if (get_option('wokiee_review_votes_schema') === '1') return;
    global $wpdb;
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';
    $table = $wpdb->prefix . 'wokiee_review_votes';
    dbDelta("CREATE TABLE $table (
        comment_id bigint(20) unsigned NOT NULL,
        voter char(64) NOT NULL,
        vote tinyint NOT NULL,
        PRIMARY KEY  (comment_id,voter)
    ) {$wpdb->get_charset_collate()};");
    if ($wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $wpdb->esc_like($table))) === $table) update_option('wokiee_review_votes_schema', '1');
});

function wokiee_review_product($id) {
    $product = function_exists('wc_get_product') ? wc_get_product($id) : false;
    return $product && get_post_status($id) === 'publish' && $product->is_visible() ? $product : false;
}

function wokiee_review_counts($id, $voter = '') {
    global $wpdb;
    $table = $wpdb->prefix . 'wokiee_review_votes';
    $row = $wpdb->get_row($wpdb->prepare("SELECT SUM(vote = 1) AS ups, SUM(vote = -1) AS downs, MAX(CASE WHEN voter = %s THEN vote ELSE 0 END) AS chosen_up, MIN(CASE WHEN voter = %s THEN vote ELSE 0 END) AS chosen_down FROM $table WHERE comment_id = %d", $voter, $voter, $id), ARRAY_A);
    return array('up' => (int) ($row['ups'] ?? 0), 'down' => (int) ($row['downs'] ?? 0), 'selected' => (int) (($row['chosen_up'] ?? 0) ?: ($row['chosen_down'] ?? 0)));
}

function wokiee_review_voter($request) {
    $token = $request->get_header('x-wokiee-voter');
    return preg_match('/^[a-f0-9]{64}$/', $token) ? hash_hmac('sha256', $token, wp_salt('auth')) : '';
}

add_action('rest_api_init', function () {
    register_rest_route('wokiee/v1', '/reviews', array(
        array('methods' => 'GET', 'permission_callback' => '__return_true', 'callback' => 'wokiee_reviews_list'),
        array('methods' => 'POST', 'permission_callback' => '__return_true', 'callback' => 'wokiee_reviews_submit'),
    ));
    register_rest_route('wokiee/v1', '/reviews/(?P<id>\d+)/vote', array(
        'methods' => 'POST', 'permission_callback' => '__return_true', 'callback' => 'wokiee_reviews_vote',
    ));
});

function wokiee_reviews_list($request) {
    $id = absint($request['product']);
    $product = wokiee_review_product($id);
    if (!$product) return new WP_Error('not_found', 'Product not found.', array('status' => 404));
    $page = max(1, absint($request['page']));
    $per_page = 10;
    $args = array('post_id' => $id, 'status' => 'approve', 'type' => 'review', 'parent' => 0);
    $total = (int) get_comments(array_merge($args, array('count' => true)));
    $comments = get_comments(array_merge($args, array('number' => $per_page, 'offset' => ($page - 1) * $per_page, 'orderby' => 'comment_date_gmt', 'order' => 'DESC')));
    $replies = array();
    if ($comments) {
        $children = get_comments(array(
            'post_id' => $id,
            'parent__in' => wp_list_pluck($comments, 'comment_ID'),
            'status' => 'approve',
            'type__in' => array('comment', 'review'),
            'orderby' => array('comment_date_gmt' => 'ASC', 'comment_ID' => 'ASC'),
        ));
        foreach ($children as $child) {
            $replies[$child->comment_parent][] = array(
                'author' => $child->comment_author,
                'date' => get_comment_date('c', $child),
                'content' => wp_strip_all_tags($child->comment_content),
            );
        }
    }
    $voter = wokiee_review_voter($request);
    $reviews = array();
    foreach ($comments as $comment) {
        $images = array();
        $full_images = array();
        foreach ((array) get_comment_meta($comment->comment_ID, '_wokiee_review_images', true) as $attachment) {
            $url = wp_get_attachment_image_url((int) $attachment, 'medium');
            if ($url) {
                $images[] = $url;
                $full_images[] = wp_get_attachment_image_url((int) $attachment, 'full') ?: $url;
            }
        }
        $reviews[] = array(
            'id' => (int) $comment->comment_ID, 'author' => $comment->comment_author,
            'date' => get_comment_date('c', $comment), 'content' => wp_strip_all_tags($comment->comment_content),
            'rating' => (int) get_comment_meta($comment->comment_ID, 'rating', true),
            'verified' => (bool) get_comment_meta($comment->comment_ID, 'verified', true),
            'images' => $images, 'fullImages' => $full_images, 'votes' => wokiee_review_counts($comment->comment_ID, $voter),
            'replies' => $replies[$comment->comment_ID] ?? array(),
        );
    }
    return rest_ensure_response(array('reviews' => $reviews, 'total' => $total, 'page' => $page, 'pages' => (int) ceil($total / $per_page), 'average' => (float) $product->get_average_rating(), 'canSubmit' => comments_open($id) && get_option('woocommerce_enable_reviews') === 'yes' && !get_option('comment_registration') && get_option('woocommerce_review_rating_verification_required') !== 'yes'));
}

function wokiee_reviews_submit($request) {
    $id = absint($request['productId']);
    $product = wokiee_review_product($id);
    if (!$product || !comments_open($id) || get_option('woocommerce_enable_reviews') !== 'yes') return new WP_Error('unavailable', 'Reviews are not available for this product.', array('status' => 403));
    if (get_option('comment_registration') || get_option('woocommerce_review_rating_verification_required') === 'yes') return new WP_Error('login_required', 'Reviews require an eligible signed-in customer.', array('status' => 403));
    foreach (array('name', 'email', 'content', 'website') as $key) {
        if (!is_string($request[$key] ?? '')) return new WP_Error('invalid', 'Please check your details.', array('status' => 400));
    }
    if (($request['website'] ?? '') !== '') return rest_ensure_response(array('success' => true));
    $parent_id = $request->has_param('parentId') ? filter_var($request['parentId'], FILTER_VALIDATE_INT, array('options' => array('min_range' => 1))) : null;
    if ($parent_id !== null) {
        $parent = $parent_id ? get_comment($parent_id) : null;
        if (!$parent || (int) $parent->comment_post_ID !== $id || (int) $parent->comment_parent !== 0 || $parent->comment_type !== 'review' || $parent->comment_approved !== '1') {
            return new WP_Error('invalid_parent', 'Review not found.', array('status' => 404));
        }
    }
    $name = sanitize_text_field($request['name']);
    $email = sanitize_email($request['email']);
    $content = sanitize_textarea_field($request['content']);
    $rating = filter_var($request['rating'], FILTER_VALIDATE_INT);
    if (!$name || strlen($name) > 200 || !is_email($email) || strlen($email) > 254 || !$content || strlen($content) > 10000 || (!$parent_id && ($rating < 1 || $rating > 5))) return new WP_Error('invalid', 'Please check your details.', array('status' => 400));
    $files = $request->get_file_params()['images'] ?? null;
    if ($parent_id && $files) return new WP_Error('images', 'Replies do not support images.', array('status' => 400));
    $uploads = array();
    if ($files && is_array($files['name'])) {
        if (count($files['name']) > 3) return new WP_Error('images', 'Upload up to 3 images.', array('status' => 400));
        foreach ($files['name'] as $index => $name_file) {
            $file = array('name' => $name_file, 'type' => $files['type'][$index], 'tmp_name' => $files['tmp_name'][$index], 'error' => $files['error'][$index], 'size' => $files['size'][$index]);
            $info = $file['error'] === UPLOAD_ERR_OK && $file['size'] <= 2 * MB_IN_BYTES ? @getimagesize($file['tmp_name']) : false;
            if (!$info || !in_array($info['mime'], array('image/jpeg', 'image/png', 'image/webp'), true) || $info[0] * $info[1] > 20000000) return new WP_Error('images', 'Use JPEG, PNG or WebP images up to 2 MB each.', array('status' => 400));
            $uploads[] = $file;
        }
    }
    $kind = $parent_id ? 'reply' : 'review';
    $rate_key = "wokiee_{$kind}_" . hash_hmac('sha256', strtolower($email), wp_salt('auth'));
    if (get_transient($rate_key)) return new WP_Error('rate', "Please wait before submitting another {$kind}.", array('status' => 429));
    $comment_data = array(
        'comment_post_ID' => $id, 'comment_author' => $name, 'comment_author_email' => $email,
        'comment_author_url' => '', 'comment_content' => $content,
        'comment_parent' => $parent_id ?? 0, 'comment_type' => $parent_id ? 'comment' : 'review',
    );
    if (!$parent_id) $comment_data['comment_meta'] = array('rating' => $rating, 'verified' => 0);
    $moderate = static function ($approved) {
        return in_array($approved, array(1, '1', true), true) ? 0 : $approved;
    };
    add_filter('pre_comment_approved', $moderate, PHP_INT_MAX);
    try {
        $comment_id = wp_new_comment(wp_slash($comment_data), true);
    } finally {
        remove_filter('pre_comment_approved', $moderate, PHP_INT_MAX);
    }
    if (!$comment_id || is_wp_error($comment_id)) return new WP_Error('failed', "Unable to submit your {$kind}.", array('status' => 400));
    require_once ABSPATH . 'wp-admin/includes/file.php';
    require_once ABSPATH . 'wp-admin/includes/media.php';
    require_once ABSPATH . 'wp-admin/includes/image.php';
    $attachment_ids = array();
    foreach ($uploads as $file) {
        $attachment = media_handle_sideload($file, $id);
        if (is_wp_error($attachment)) {
            foreach ($attachment_ids as $attachment_id) wp_delete_attachment($attachment_id, true);
            wp_delete_comment($comment_id, true);
            return new WP_Error('images', 'Could not upload images. Please try again.', array('status' => 400));
        }
        $attachment_ids[] = $attachment;
    }
    if ($attachment_ids) update_comment_meta($comment_id, '_wokiee_review_images', $attachment_ids);
    set_transient($rate_key, 1, MINUTE_IN_SECONDS);
    return rest_ensure_response(array('success' => true));
}

function wokiee_reviews_vote($request) {
    global $wpdb;
    $comment = get_comment(absint($request['id']));
    $voter = wokiee_review_voter($request);
    $vote = filter_var($request['vote'], FILTER_VALIDATE_INT);
    if (!$comment || (int) $comment->comment_parent !== 0 || $comment->comment_type !== 'review' || $comment->comment_approved !== '1' || !wokiee_review_product($comment->comment_post_ID) || !$voter || !in_array($vote, array(-1, 0, 1), true)) return new WP_Error('invalid', 'Invalid vote.', array('status' => 400));
    $table = $wpdb->prefix . 'wokiee_review_votes';
    if ($vote === 0) $result = $wpdb->delete($table, array('comment_id' => $comment->comment_ID, 'voter' => $voter));
    else $result = $wpdb->query($wpdb->prepare("INSERT INTO $table (comment_id, voter, vote) VALUES (%d, %s, %d) ON DUPLICATE KEY UPDATE vote = VALUES(vote)", $comment->comment_ID, $voter, $vote));
    if ($result === false) return new WP_Error('failed', 'Could not save your vote.', array('status' => 500));
    return rest_ensure_response(wokiee_review_counts($comment->comment_ID, $voter));
}

add_action('delete_comment', function ($id) {
    global $wpdb;
    foreach ((array) get_comment_meta($id, '_wokiee_review_images', true) as $attachment) wp_delete_attachment((int) $attachment, true);
    $wpdb->delete($wpdb->prefix . 'wokiee_review_votes', array('comment_id' => $id));
});

add_action('add_meta_boxes_comment', function ($comment) {
    if ($comment->comment_type !== 'review') return;
    add_meta_box('wokiee-review-images', 'Review images', function ($comment) {
        foreach ((array) get_comment_meta($comment->comment_ID, '_wokiee_review_images', true) as $attachment) {
            $url = wp_get_attachment_url((int) $attachment);
            if ($url) echo '<a href="' . esc_url($url) . '" target="_blank" rel="noopener">' . wp_get_attachment_image((int) $attachment, 'thumbnail') . '</a> ';
        }
    }, 'comment', 'normal');
});
