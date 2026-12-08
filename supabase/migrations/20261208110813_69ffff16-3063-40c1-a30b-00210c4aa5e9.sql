UPDATE public.knowledge_contents SET active = false WHERE id IN ('4dfa15b5-f348-43fb-80ba-fe1a7c6db10e'::uuid, '31a4c018-6c77-4715-82cf-c4a9253c85f2'::uuid) AND created_by = 'training-testimonial';
UPDATE public.training_testimonials SET auto_process = false WHERE id IN ('ad462cba-fc6d-487f-8776-9dc242d97ff3'::uuid, '3d006bde-1ac1-4a39-848b-8e71d2a98ae5'::uuid);
DO $$ BEGIN
IF (SELECT count(*) FROM public.knowledge_contents WHERE active=true AND id IN ('e711a5d5-7a90-4138-a650-c7c7bb429b35'::uuid,'4dfa15b5-f348-43fb-80ba-fe1a7c6db10e'::uuid)) <> 1 THEN RAISE EXCEPTION 'Claudio must retain exactly one active publication'; END IF;
IF (SELECT count(*) FROM public.knowledge_contents WHERE active=true AND id IN ('a1e92e2b-99d5-4035-9221-292a5079cd4e'::uuid,'31a4c018-6c77-4715-82cf-c4a9253c85f2'::uuid)) <> 1 THEN RAISE EXCEPTION 'Marco must retain exactly one active publication'; END IF;
END $$;