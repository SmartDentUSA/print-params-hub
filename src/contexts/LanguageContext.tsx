import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';

type Language = 'pt' | 'en' | 'es';

interface LanguageContextType {
  language: Language;
  /** Idioma imposto pelo endereço da página (ex.: /en/...); não conta como escolha do visitante. */
  setLanguage: (lang: Language) => void;
  /** Escolha feita pelo visitante no seletor: fica salva e vence o país. */
  chooseLanguage: (lang: Language) => void;
  manualLanguage: Language | null;
  /** Idioma sugerido pelo país (ou navegador); null enquanto não resolvido e para buscadores. */
  autoLanguage: Language | null;
  t: (key: string, params?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

// Import translations
import ptTranslations from '@/locales/pt.json';
import enTranslations from '@/locales/en.json';
import esTranslations from '@/locales/es.json';
import { cachedVisitorCountry, isBotUserAgent, resolveAutoLanguage, resolveVisitorCountry } from '@/lib/geoLanguage';

const MANUAL_KEY = 'language_manual';
const isLanguage = (v: unknown): v is Language => v === 'pt' || v === 'en' || v === 'es';
function readManual(): Language | null {
  try { const v = localStorage.getItem(MANUAL_KEY); return isLanguage(v) ? v : null; } catch { return null; }
}
/** Buscadores, pré-visualizações de link e a captura de páginas para SEO sempre recebem o idioma do endereço. */
function isAutomatedVisitor(): boolean {
  return isBotUserAgent(navigator.userAgent) || (window as any).__SMARTDENT_PRERENDER__ === true;
}

const translations = {
  pt: ptTranslations,
  en: enTranslations,
  es: esTranslations,
};

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [manualLanguage, setManualLanguage] = useState<Language | null>(readManual);
  const [autoLanguage, setAutoLanguage] = useState<Language | null>(null);
  const routeForced = useRef(false);
  const manualRef = useRef(manualLanguage);
  const [language, setLanguageState] = useState<Language>(() => {
    // Ordem: escolha do visitante > país (já conhecido nesta visita) > navegador > português.
    const manual = readManual();
    if (manual) return manual;
    if (isAutomatedVisitor()) return 'pt';
    const country = cachedVisitorCountry();
    return resolveAutoLanguage(country ?? null, navigator.language);
  });

  useEffect(() => {
    if (isAutomatedVisitor()) return;
    let alive = true;
    resolveVisitorCountry().then((country) => {
      if (!alive) return;
      const auto = resolveAutoLanguage(country, navigator.language);
      setAutoLanguage(auto);
      if (!manualRef.current && !routeForced.current) setLanguageState(auto);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    try { localStorage.setItem('language', language); } catch { /* armazenamento bloqueado */ }
    
    // Sync HTML lang attribute
    const langMap = {
      'pt': 'pt-BR',
      'en': 'en-US',
      'es': 'es-ES'
    };
    document.documentElement.lang = langMap[language];
  }, [language]);

  const setLanguage = useCallback((lang: Language) => {
    routeForced.current = true;
    setLanguageState(lang);
  }, []);

  const chooseLanguage = useCallback((lang: Language) => {
    manualRef.current = lang;
    setManualLanguage(lang);
    try { localStorage.setItem(MANUAL_KEY, lang); } catch { /* noop */ }
    setLanguageState(lang);
  }, []);

  const t = useCallback((key: string, params?: Record<string, string | number>): string => {
    const keys = key.split('.');
    let value: any = translations[language];
    
    for (const k of keys) {
      value = value?.[k];
      if (value === undefined) break;
    }
    
    // Fallback to Portuguese if translation not found
    if (value === undefined) {
      let fallback: any = translations.pt;
      for (const k of keys) {
        fallback = fallback?.[k];
        if (fallback === undefined) break;
      }
      value = fallback || key;
    }
    
    // Replace parameters if provided
    if (params && typeof value === 'string') {
      Object.entries(params).forEach(([param, val]) => {
        value = value.replace(`{{${param}}}`, String(val));
      });
    }
    
    return value || key;
  }, [language]);

  const value = useMemo(() => ({
    language,
    setLanguage,
    chooseLanguage,
    manualLanguage,
    autoLanguage,
    t
  }), [language, setLanguage, chooseLanguage, manualLanguage, autoLanguage, t]);

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
}
