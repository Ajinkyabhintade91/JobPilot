-- Email intake (roadmap R3). The worker reads ONE Gmail label over IMAP:
--   * job-alert emails (LinkedIn / Indeed)  -> new rows in jobs
--   * replies to applications               -> an email_events row with a
--     suggested status; jobs.status only changes when the user confirms it
-- Extends the BRD's email_events table additively. application_id is left
-- unused: the dashboard deletes applications rows (discard kit), and the
-- pipeline status lives on jobs, so events point at jobs instead.

ALTER TABLE email_events
  ADD COLUMN IF NOT EXISTS job_id uuid REFERENCES jobs (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'application_update',
  ADD COLUMN IF NOT EXISTS board text,                 -- linkedin|indeed for alerts
  ADD COLUMN IF NOT EXISTS from_name text,
  ADD COLUMN IF NOT EXISTS from_address text,
  ADD COLUMN IF NOT EXISTS subject text,
  ADD COLUMN IF NOT EXISTS company_guess text,
  ADD COLUMN IF NOT EXISTS suggested_status text,
  ADD COLUMN IF NOT EXISTS review_state text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS jobs_found int,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

ALTER TABLE email_events DROP CONSTRAINT IF EXISTS email_events_kind_check;
ALTER TABLE email_events ADD CONSTRAINT email_events_kind_check
  CHECK (kind IN ('job_alert', 'application_update'));

-- pending   = waiting for the user (a suggested status change)
-- info      = nothing to apply (alert digest, acknowledgement, already applied)
-- confirmed / dismissed = the user's decision
ALTER TABLE email_events DROP CONSTRAINT IF EXISTS email_events_review_state_check;
ALTER TABLE email_events ADD CONSTRAINT email_events_review_state_check
  CHECK (review_state IN ('pending', 'info', 'confirmed', 'dismissed'));

ALTER TABLE email_events DROP CONSTRAINT IF EXISTS email_events_suggested_status_check;
ALTER TABLE email_events ADD CONSTRAINT email_events_suggested_status_check
  CHECK (suggested_status IS NULL OR suggested_status IN
    ('applied', 'interview', 'oa', 'offer', 'rejected_by_them'));

CREATE INDEX IF NOT EXISTS email_events_review_idx ON email_events (review_state, received_at DESC);
CREATE INDEX IF NOT EXISTS email_events_job_idx ON email_events (job_id);

-- Apply a suggested status. SECURITY INVOKER: row-level security still
-- applies, so a user can only confirm their own events and move their own
-- jobs. target_job lets the user pick the job when the worker could not.
CREATE OR REPLACE FUNCTION confirm_email_event(event_id uuid, target_job uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  ev email_events%ROWTYPE;
  job uuid;
BEGIN
  SELECT * INTO ev FROM email_events WHERE id = event_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'email event not found';
  END IF;
  IF ev.suggested_status IS NULL THEN
    RAISE EXCEPTION 'this email has no status change to apply';
  END IF;
  job := COALESCE(target_job, ev.job_id);
  IF job IS NULL THEN
    RAISE EXCEPTION 'choose the job this email is about first';
  END IF;
  UPDATE jobs SET status = ev.suggested_status WHERE id = job;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job not found';
  END IF;
  UPDATE email_events SET review_state = 'confirmed', job_id = job WHERE id = event_id;
END;
$$;

REVOKE ALL ON FUNCTION confirm_email_event(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION confirm_email_event(uuid, uuid) TO authenticated;

-- PostgREST caches the schema; make the new columns and RPC visible now
NOTIFY pgrst, 'reload schema';
