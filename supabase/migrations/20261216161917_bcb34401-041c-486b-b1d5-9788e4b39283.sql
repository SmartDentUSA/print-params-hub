ALTER TABLE public.deals DISABLE TRIGGER trg_email_flow_deal;
ALTER TABLE public.lead_form_submissions DISABLE TRIGGER trg_email_flow_form;
ALTER TABLE public.lead_activity_log DISABLE TRIGGER trg_dispatch_cognitive_on_timeline;
SELECT cron.alter_job(job_id := 180, active := false);
SELECT cron.alter_job(job_id := 11, active := false);