-- JanSetu — MySQL / MariaDB (XAMPP) Primary Schema
-- Engine: InnoDB | Charset: utf8mb4 (full Marathi/Hindi Devanagari + English support)

CREATE DATABASE IF NOT EXISTS jansetu_grievance
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE jansetu_grievance;

-- 1. Synthetic Department Directory (20 rows from department_directory.csv)
CREATE TABLE IF NOT EXISTS departments (
    department_id VARCHAR(16) NOT NULL PRIMARY KEY,
    department_name VARCHAR(160) NOT NULL,
    service_scope TEXT NOT NULL,
    jurisdiction_type VARCHAR(64) NOT NULL,
    jurisdiction_mapping VARCHAR(160) NOT NULL,
    contact_email_demo VARCHAR(160) NOT NULL,
    contact_channel VARCHAR(128) NOT NULL,
    mock_webhook_id VARCHAR(64) NOT NULL,
    is_real_contact TINYINT(1) NOT NULL DEFAULT 0,
    notes TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Grievance Category Master (30 rows from grievance_category_master.csv — Policy Source of Truth)
CREATE TABLE IF NOT EXISTS grievance_categories (
    category_id VARCHAR(16) NOT NULL PRIMARY KEY,
    category VARCHAR(120) NOT NULL,
    subcategory VARCHAR(160) NOT NULL,
    responsible_department_id VARCHAR(16) NOT NULL,
    responsible_department VARCHAR(160) NOT NULL,
    default_assignee VARCHAR(160) NOT NULL,
    sla_days INT NOT NULL,
    `sensitive` TINYINT(1) NOT NULL DEFAULT 0,
    identity_hiding TINYINT(1) NOT NULL DEFAULT 0,
    default_priority VARCHAR(24) NOT NULL,
    auto_resolution_allowed TINYINT(1) NOT NULL DEFAULT 1,
    policy_note TEXT NOT NULL,
    INDEX idx_cat_dept (responsible_department_id),
    CONSTRAINT fk_cat_department
      FOREIGN KEY (responsible_department_id) REFERENCES departments(department_id)
      ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Grievances (800 Mock History + Live Submissions)
CREATE TABLE IF NOT EXISTS grievances (
    grievance_id VARCHAR(32) NOT NULL PRIMARY KEY,
    complaint_text TEXT NOT NULL,
    original_text TEXT NOT NULL,
    detected_language VARCHAR(64) NOT NULL DEFAULT 'English',
    category_id VARCHAR(16) NOT NULL,
    category VARCHAR(120) NOT NULL,
    subcategory VARCHAR(160) NOT NULL,
    department_id VARCHAR(16) NOT NULL,
    assigned_officer VARCHAR(160) NOT NULL DEFAULT '',
    broad_location_taluka VARCHAR(80) NOT NULL,
    broad_location_locality VARCHAR(120) NOT NULL,
    submission_date VARCHAR(24) NOT NULL,
    resolution_date VARCHAR(24) NOT NULL DEFAULT '',
    status VARCHAR(32) NOT NULL,
    resolution_text TEXT NOT NULL,
    citizen_feedback VARCHAR(120) NOT NULL DEFAULT 'Not yet provided',
    priority VARCHAR(24) NOT NULL,
    sla_days INT NOT NULL,
    `sensitive` TINYINT(1) NOT NULL DEFAULT 0,
    identity_hiding TINYINT(1) NOT NULL DEFAULT 0,
    resolution_actor VARCHAR(64) NOT NULL DEFAULT 'NOT_RESOLVED',
    ai_auto_closed TINYINT(1) NOT NULL DEFAULT 0,
    human_review_required TINYINT(1) NOT NULL DEFAULT 0,
    human_review_status VARCHAR(64) NOT NULL DEFAULT 'NOT_REQUIRED',
    confidence DOUBLE NOT NULL DEFAULT 1.0,
    related_grievance_ids LONGTEXT NOT NULL,
    pii_redacted_summary TEXT NOT NULL,
    citizen_name VARCHAR(120) NOT NULL DEFAULT '',
    citizen_mobile VARCHAR(32) NOT NULL DEFAULT '',
    citizen_email VARCHAR(160) NOT NULL DEFAULT '',
    hide_personal_details TINYINT(1) NOT NULL DEFAULT 0,
    tracking_token_hash VARCHAR(64) NOT NULL DEFAULT '',
    citizen_user_id VARCHAR(32) NOT NULL DEFAULT '',
    citizen_email_hash VARCHAR(64) NOT NULL DEFAULT '',
    location_lat DOUBLE NULL DEFAULT NULL,
    location_lng DOUBLE NULL DEFAULT NULL,
    location_accuracy_m DOUBLE NULL DEFAULT NULL,
    location_label VARCHAR(255) NOT NULL DEFAULT '',
    location_captured_at VARCHAR(48) NOT NULL DEFAULT '',
    location_source VARCHAR(32) NOT NULL DEFAULT '',
    data_origin VARCHAR(48) NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    created_at VARCHAR(48) NOT NULL,
    INDEX idx_grv_status (status),
    INDEX idx_grv_cat (category_id),
    INDEX idx_grv_dept (department_id),
    INDEX idx_grv_taluka (broad_location_taluka),
    INDEX idx_grv_subdate (submission_date),
    INDEX idx_grv_cit_user (citizen_user_id),
    INDEX idx_grv_cit_email_hash (citizen_email_hash),
    CONSTRAINT fk_grv_category
      FOREIGN KEY (category_id) REFERENCES grievance_categories(category_id)
      ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_grv_department
      FOREIGN KEY (department_id) REFERENCES departments(department_id)
      ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Dense Vector Store (192-D float32 Embeddings + Explainable Concepts for Case Memory RAG)
CREATE TABLE IF NOT EXISTS grievance_vectors (
    grievance_id VARCHAR(32) NOT NULL PRIMARY KEY,
    model_name VARCHAR(80) NOT NULL,
    dimensions INT NOT NULL,
    content_hash VARCHAR(64) NOT NULL,
    vector_blob LONGBLOB NOT NULL,
    top_concepts_json LONGTEXT NOT NULL,
    vector_preview_json LONGTEXT NOT NULL,
    data_origin VARCHAR(48) NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    indexed_at VARCHAR(48) NOT NULL,
    INDEX idx_vec_origin (data_origin),
    CONSTRAINT fk_vec_grievance
      FOREIGN KEY (grievance_id) REFERENCES grievances(grievance_id)
      ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Autonomous & Officer Mock Work Orders
CREATE TABLE IF NOT EXISTS work_orders (
    work_order_id VARCHAR(32) NOT NULL PRIMARY KEY,
    grievance_id VARCHAR(32) NOT NULL,
    department_id VARCHAR(16) NOT NULL,
    department_name VARCHAR(160) NOT NULL,
    assignee VARCHAR(160) NOT NULL,
    priority VARCHAR(24) NOT NULL,
    summary TEXT NOT NULL,
    status VARCHAR(48) NOT NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at VARCHAR(48) NOT NULL,
    INDEX idx_wo_grv (grievance_id),
    INDEX idx_wo_dept (department_id),
    CONSTRAINT fk_wo_grievance
      FOREIGN KEY (grievance_id) REFERENCES grievances(grievance_id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_wo_department
      FOREIGN KEY (department_id) REFERENCES departments(department_id)
      ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Simulated Department Webhooks & Notifications
CREATE TABLE IF NOT EXISTS notifications (
    notification_id VARCHAR(32) NOT NULL PRIMARY KEY,
    grievance_id VARCHAR(32) NOT NULL,
    department_id VARCHAR(16) NOT NULL,
    channel VARCHAR(128) NOT NULL,
    mock_webhook_id VARCHAR(64) NOT NULL,
    mock_email VARCHAR(160) NOT NULL,
    payload_json LONGTEXT NOT NULL,
    is_simulated TINYINT(1) NOT NULL DEFAULT 1,
    created_at VARCHAR(48) NOT NULL,
    INDEX idx_ntf_grv (grievance_id),
    INDEX idx_ntf_dept (department_id),
    CONSTRAINT fk_ntf_grievance
      FOREIGN KEY (grievance_id) REFERENCES grievances(grievance_id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_ntf_department
      FOREIGN KEY (department_id) REFERENCES departments(department_id)
      ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Immutable Policy & Tool Execution Audit Log
CREATE TABLE IF NOT EXISTS audit_logs (
    audit_id VARCHAR(32) NOT NULL PRIMARY KEY,
    timestamp VARCHAR(48) NOT NULL,
    actor VARCHAR(64) NOT NULL,
    model_or_agent VARCHAR(80) NOT NULL,
    confidence DOUBLE NULL,
    tool_action VARCHAR(80) NOT NULL,
    affected_record VARCHAR(64) NOT NULL,
    policy_rule TEXT NOT NULL,
    summary TEXT NOT NULL,
    trace_id VARCHAR(48) NOT NULL DEFAULT '',
    prev_hash VARCHAR(64) NOT NULL DEFAULT '',
    entry_hash VARCHAR(64) NOT NULL DEFAULT '',
    INDEX idx_aud_record (affected_record),
    INDEX idx_aud_action (tool_action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Agentic 8-Step Execution Traces
CREATE TABLE IF NOT EXISTS agent_traces (
    trace_id VARCHAR(48) NOT NULL PRIMARY KEY,
    grievance_id VARCHAR(32) NOT NULL DEFAULT '',
    input_text TEXT NOT NULL,
    detected_language VARCHAR(64) NOT NULL,
    steps_json LONGTEXT NOT NULL,
    total_latency_ms INT NOT NULL,
    created_at VARCHAR(48) NOT NULL,
    INDEX idx_trc_grv (grievance_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Internal atomic ID sequence table (prevents race-condition ID collisions)
CREATE TABLE IF NOT EXISTS id_sequences (
    seq_name VARCHAR(32) NOT NULL PRIMARY KEY,
    next_val BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Server-side JWT revocation blocklist (jti -> expiry epoch seconds)
CREATE TABLE IF NOT EXISTS revoked_tokens (
    jti VARCHAR(64) NOT NULL PRIMARY KEY,
    expires_at BIGINT NOT NULL,
    revoked_at VARCHAR(48) NOT NULL,
    INDEX idx_revoked_exp (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Encrypted Original Message Vault (only revealed after explicit Admin approval)
CREATE TABLE IF NOT EXISTS grievance_pii_vault (
    grievance_id VARCHAR(32) NOT NULL PRIMARY KEY,
    encrypted_original_text LONGTEXT NOT NULL,
    pii_detected_json LONGTEXT NOT NULL,
    created_at VARCHAR(48) NOT NULL,
    CONSTRAINT fk_vault_grievance
      FOREIGN KEY (grievance_id) REFERENCES grievances(grievance_id)
      ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Officer -> Admin permission workflow to view unmasked original text
CREATE TABLE IF NOT EXISTS pii_access_requests (
    request_id VARCHAR(32) NOT NULL PRIMARY KEY,
    grievance_id VARCHAR(32) NOT NULL,
    requester_actor VARCHAR(64) NOT NULL,
    requester_role VARCHAR(32) NOT NULL,
    department_id VARCHAR(16) NOT NULL,
    reason TEXT NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    reviewed_by VARCHAR(64) NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL,
    requested_at VARCHAR(48) NOT NULL,
    reviewed_at VARCHAR(48) NOT NULL DEFAULT '',
    INDEX idx_pii_req_grv (grievance_id),
    INDEX idx_pii_req_status (status),
    INDEX idx_pii_req_actor (requester_actor),
    CONSTRAINT fk_piireq_grievance
      FOREIGN KEY (grievance_id) REFERENCES grievances(grievance_id)
      ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Shared multi-worker sliding-window rate limit hits
CREATE TABLE IF NOT EXISTS rate_limit_hits (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    rate_key VARCHAR(180) NOT NULL,
    hit_ts DOUBLE NOT NULL,
    INDEX idx_rl_key_ts (rate_key, hit_ts),
    INDEX idx_rl_ts (hit_ts)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Officer & Admin User Directory (seeded from env defaults, manageable by Admin)
CREATE TABLE IF NOT EXISTS users (
    username VARCHAR(64) NOT NULL PRIMARY KEY,
    password_hash VARCHAR(256) NOT NULL,
    role VARCHAR(32) NOT NULL,
    actor VARCHAR(80) NOT NULL,
    departments_json TEXT NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    token_version INT NOT NULL DEFAULT 1,
    created_at VARCHAR(48) NOT NULL,
    updated_at VARCHAR(48) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Citizen Status Update Notifications (Email / SMS / In-App Feed)
CREATE TABLE IF NOT EXISTS citizen_notifications (
    notification_id VARCHAR(32) NOT NULL PRIMARY KEY,
    grievance_id VARCHAR(32) NOT NULL,
    event_type VARCHAR(64) NOT NULL,
    channel VARCHAR(64) NOT NULL,
    recipient_email VARCHAR(160) NOT NULL DEFAULT '',
    recipient_mobile VARCHAR(32) NOT NULL DEFAULT '',
    subject VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    delivery_status VARCHAR(48) NOT NULL,
    is_simulated TINYINT(1) NOT NULL DEFAULT 1,
    created_at VARCHAR(48) NOT NULL,
    INDEX idx_cntf_grv (grievance_id),
    INDEX idx_cntf_created (created_at),
    CONSTRAINT fk_cntf_grievance
      FOREIGN KEY (grievance_id) REFERENCES grievances(grievance_id)
      ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Citizen Accounts (password + 4-digit email OTP)
CREATE TABLE IF NOT EXISTS citizen_users (
    citizen_id VARCHAR(32) NOT NULL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    mobile VARCHAR(32) NOT NULL DEFAULT '',
    email VARCHAR(160) NOT NULL UNIQUE,
    password_hash VARCHAR(256) NOT NULL DEFAULT '',
    email_verified TINYINT(1) NOT NULL DEFAULT 1,
    last_login_at VARCHAR(48) NOT NULL DEFAULT '',
    created_at VARCHAR(48) NOT NULL,
    updated_at VARCHAR(48) NOT NULL,
    INDEX idx_cit_mobile (mobile)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ephemeral 4-Digit Email OTP Challenges (salted HMAC hash + expiry)
CREATE TABLE IF NOT EXISTS citizen_otps (
    email VARCHAR(160) NOT NULL PRIMARY KEY,
    otp_hash VARCHAR(128) NOT NULL,
    pending_name VARCHAR(120) NOT NULL DEFAULT '',
    pending_mobile VARCHAR(32) NOT NULL DEFAULT '',
    pending_password_hash VARCHAR(256) NOT NULL DEFAULT '',
    attempts INT NOT NULL DEFAULT 0,
    expires_at BIGINT NOT NULL,
    created_at VARCHAR(48) NOT NULL,
    INDEX idx_otp_exp (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Evidence Photos & Live Camera Attachments (EXIF-stripped, SHA-256 verified)
CREATE TABLE IF NOT EXISTS grievance_attachments (
    attachment_id VARCHAR(32) NOT NULL PRIMARY KEY,
    grievance_id VARCHAR(32) NOT NULL,
    file_name VARCHAR(160) NOT NULL,
    mime_type VARCHAR(64) NOT NULL,
    file_size INT NOT NULL,
    capture_source VARCHAR(32) NOT NULL DEFAULT 'FILE_UPLOAD',
    sha256_hash VARCHAR(64) NOT NULL,
    image_blob LONGBLOB NOT NULL,
    created_at VARCHAR(48) NOT NULL,
    INDEX idx_att_grv (grievance_id),
    CONSTRAINT fk_att_grievance
      FOREIGN KEY (grievance_id) REFERENCES grievances(grievance_id)
      ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
