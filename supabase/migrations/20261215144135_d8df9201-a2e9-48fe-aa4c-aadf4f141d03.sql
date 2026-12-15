CREATE INDEX IF NOT EXISTS idx_clinical_case_media_step ON public.clinical_case_media (step_id);
CREATE INDEX IF NOT EXISTS idx_clinical_case_media_followup ON public.clinical_case_media (followup_id);

CREATE POLICY "clinical_cases_service_only" ON public.clinical_cases FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "clinical_case_authors_service_only" ON public.clinical_case_authors FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "clinical_case_steps_service_only" ON public.clinical_case_steps FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "clinical_case_followups_service_only" ON public.clinical_case_followups FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "clinical_case_media_service_only" ON public.clinical_case_media FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "clinical_case_history_service_only" ON public.clinical_case_history FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "clinical_professional_folders_service_only" ON public.clinical_professional_folders FOR ALL TO service_role USING (true) WITH CHECK (true);