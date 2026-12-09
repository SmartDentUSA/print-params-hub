# Knowledge Base

- Parameter cards and tables use `formatParameterValue` with no forced decimal padding; match the system parameter editor without rounding stored fractions.

- Knowledge Base shell glass styling lives in one presentation-only layer (`shell/kbGlassStyles.ts`) scoped to `.kbs-root` and loaded after the base styles; this keeps every KB tab matching the institutional page without leaking into shared course/agenda styles.
