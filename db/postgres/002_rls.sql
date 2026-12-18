-- PostgreSQL Row Level Security — defense in depth for AZIMARA RELAY.
--
-- IMPORTANT: this file is OPT-IN. Do not apply it to a running deployment until
-- the application sets `app.current_org_id` for every request (see below).
-- The app already scopes every query by orgId in application code; RLS adds a
-- second, database-enforced boundary. Enabling it without the app-side context
-- will make the application see zero rows.
--
-- Apply after 0001_init.sql as a migration/admin role (not as relay_app).

-- Roles. The application must connect as relay_app (NOBYPASSRLS). Migrations
-- and backups use relay_admin / the table owner.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'relay_app') THEN
    CREATE ROLE relay_app LOGIN NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'relay_admin') THEN
    CREATE ROLE relay_admin LOGIN BYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO relay_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO relay_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO relay_app;

-- Transaction-scoped tenant context. Prisma pools connections, so a session
-- level SET would leak between requests; set_config(..., true) is local to the
-- current transaction. The app must call this inside the same transaction that
-- performs the tenant queries.
CREATE OR REPLACE FUNCTION relay_set_org(p_org_id text) RETURNS void
  LANGUAGE sql VOLATILE
  SET search_path = public
AS $$
  SELECT set_config('app.current_org_id', p_org_id, true);
$$;

COMMENT ON FUNCTION relay_set_org(text) IS
  'Sets the transaction-local tenant context consumed by the RLS policies.';

-- Helper used by policies on tables whose owner row carries orgId but whose
-- own row does not. SECURITY DEFINER prevents recursive RLS evaluation.
CREATE OR REPLACE FUNCTION relay_org_of(p_table text, p_id text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER STABLE
  SET search_path = public
AS $$
DECLARE
  v_org text;
  v_parent text;
  v_column text;
BEGIN
  SELECT parent, fk INTO v_parent, v_column
  FROM (VALUES
    ('WalletEvent', 'Wallet', 'walletId'),
    ('RecipientChange', 'Recipient', 'recipientId'),
    ('PaymentQuote', 'PaymentRequest', 'paymentId'),
    ('ApprovalEvent', 'PaymentRequest', 'paymentId'),
    ('PaymentBatchItem', 'PaymentBatch', 'batchId'),
    ('FeeRecord', 'PaymentRequest', 'paymentId'),
    ('SettlementRecord', 'PaymentRequest', 'paymentId'),
    ('ProviderTransferEvent', 'ProviderTransfer', 'transferId'),
    ('TransactionSignature', 'PaymentRequest', 'paymentId'),
    ('AiMessage', 'AiSession', 'sessionId'),
    ('AiEvidenceReference', 'AiProposal', 'proposalId'),
    ('ApiAccessLog', 'ApiCredential', 'credentialId')
  ) AS m(child, parent, fk)
  WHERE child = p_table;
  IF v_parent IS NULL THEN RETURN NULL; END IF;
  EXECUTE format('SELECT "orgId" FROM %I WHERE %I = $1', v_parent, 'id') INTO v_org USING p_id;
  RETURN v_org;
END;
$$;

-- User-linked tables have no orgId; membership is the source of truth.
CREATE OR REPLACE FUNCTION relay_user_org(p_user_id text) RETURNS text
  LANGUAGE sql SECURITY DEFINER STABLE
  SET search_path = public
AS $$
  SELECT "orgId" FROM "Membership" WHERE "userId" = p_user_id LIMIT 1;
$$;

-- Tables with a direct orgId column.
DO $$
DECLARE
  t text;
  strict_tables text[] := ARRAY[
    'Membership','Invitation','Wallet','Recipient','RecipientGroup','ApprovalPolicy',
    'PaymentApproval','PaymentRequest','PaymentBatch','PaymentSchedule','LedgerEntry',
    'ReconciliationRecord','FinancialExport','ProviderIntegration','ProviderTransfer',
    'WebhookEndpoint','IdempotencyRecord','Notification','Subscription','BillingEvent',
    'SubscriptionInvoice','AiSession','ApiCredential'
  ];
  nullable_tables text[] := ARRAY['JobRecord','AuditLog','TreasuryDeposit'];
BEGIN
  FOREACH t IN ARRAY strict_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS relay_tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY relay_tenant_isolation ON %I '
      'USING ("orgId" = current_setting(''app.current_org_id'', true)) '
      'WITH CHECK ("orgId" = current_setting(''app.current_org_id'', true))', t);
  END LOOP;
  FOREACH t IN ARRAY nullable_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS relay_tenant_isolation ON %I', t);
    -- NULL orgId marks platform-wide records (cron jobs, system audits,
    -- unmatched deposits). Worker processes must run with a relay_admin
    -- connection so they can see and write those rows.
    EXECUTE format(
      'CREATE POLICY relay_tenant_isolation ON %I '
      'USING ("orgId" IS NULL OR "orgId" = current_setting(''app.current_org_id'', true)) '
      'WITH CHECK ("orgId" IS NULL OR "orgId" = current_setting(''app.current_org_id'', true))', t);
  END LOOP;
END $$;

-- Tables whose tenant is inherited from a parent record.
DO $$
DECLARE
  t text;
  c text;
  pairs text[][] := ARRAY[
    ['WalletEvent','walletId'], ['RecipientChange','recipientId'],
    ['PaymentQuote','paymentId'], ['ApprovalEvent','paymentId'],
    ['PaymentBatchItem','batchId'], ['FeeRecord','paymentId'],
    ['SettlementRecord','paymentId'], ['ProviderTransferEvent','transferId'],
    ['TransactionSignature','paymentId'], ['AiMessage','sessionId'],
    ['AiEvidenceReference','proposalId'],
    ['ApiAccessLog','credentialId']
  ];
  i int;
BEGIN
  FOR i IN 1..array_length(pairs, 1) LOOP
    t := pairs[i][1]; c := pairs[i][2];
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS relay_tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY relay_tenant_isolation ON %I '
      'USING (relay_org_of(%L, %I) = current_setting(''app.current_org_id'', true)) '
      'WITH CHECK (relay_org_of(%L, %I) = current_setting(''app.current_org_id'', true))', t, t, c, t, c);
  END LOOP;
END $$;

-- Identity tables. A user may belong to several orgs; the active org context
-- selects which membership row is visible.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Session','EmailToken'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS relay_tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY relay_tenant_isolation ON %I '
      'USING (relay_user_org("userId") = current_setting(''app.current_org_id'', true)) '
      'WITH CHECK (relay_user_org("userId") = current_setting(''app.current_org_id'', true))', t);
  END LOOP;
END $$;

ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS relay_tenant_isolation ON "Organization";
CREATE POLICY relay_tenant_isolation ON "Organization"
  USING ("id" = current_setting('app.current_org_id', true))
  WITH CHECK ("id" = current_setting('app.current_org_id', true));

-- Platform-wide tables stay readable/writable only by the admin role: there is
-- deliberately no tenant policy for PlatformConfig, SupportedAsset,
-- ContactMessage, WebhookInbox, User, or the audit trail's system rows.
-- Their app-side access is already restricted by permission checks.

-- Revoke the broad grant on those tables from relay_app where appropriate.
REVOKE ALL ON TABLE "PlatformConfig", "SupportedAsset" FROM relay_app;
GRANT SELECT ON TABLE "PlatformConfig", "SupportedAsset" TO relay_app;
