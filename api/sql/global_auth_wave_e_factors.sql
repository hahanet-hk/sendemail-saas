-- Wave E: ensure oauth_accounts exists for Google／factor linking (Expand).
-- Safe to re-run. Does not drop data.

CREATE TABLE IF NOT EXISTS global_auth.oauth_accounts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  provider VARCHAR(32) NOT NULL,
  provider_user_id VARCHAR(191) NOT NULL,
  email VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_oauth_provider_uid (provider, provider_user_id),
  KEY idx_oauth_user (user_id),
  CONSTRAINT fk_oauth_accounts_user FOREIGN KEY (user_id) REFERENCES global_auth.users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Existing prod table may lack email (pre-Wave E).
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = 'global_auth' AND TABLE_NAME = 'oauth_accounts' AND COLUMN_NAME = 'email'
);
SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE global_auth.oauth_accounts ADD COLUMN email VARCHAR(255) NULL AFTER provider_user_id',
  'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Optional pending social login when email ownership not yet proven (OTP step).
CREATE TABLE IF NOT EXISTS global_auth.oauth_link_pending (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  token_hash CHAR(64) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  provider_user_id VARCHAR(191) NOT NULL,
  email VARCHAR(255) NOT NULL,
  full_name VARCHAR(255) NULL,
  email_verified TINYINT(1) NOT NULL DEFAULT 0,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_oauth_link_pending_token (token_hash),
  KEY idx_oauth_link_pending_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
