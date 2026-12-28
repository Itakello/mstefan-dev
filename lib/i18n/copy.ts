import type { Locale } from "./config";

export type PublicPage = "home" | "projects" | "about" | "activity";

export const publicPagePaths = {
  home: "/",
  projects: "/projects",
  about: "/about",
  activity: "/activity",
} as const;

export type PublicPath =
  | (typeof publicPagePaths)[PublicPage]
  | "/websites"
  | "/mail-rules"
  | "/mail-rules/privacy";

type SiteCopy = {
  nav: Record<PublicPage, string>;
  metadata: Record<PublicPage, { title: string; description: string }>;
  header: {
    homeLabel: string;
    spinLogo: string;
    primaryNavigation: string;
    navigationPreferences: string;
    portraitAlt: string;
    themeToggle: string;
    openNavigation: string;
    closeNavigation: string;
    lightMode: string;
    darkMode: string;
  };
  language: {
    label: string;
    select: string;
    names: Record<Locale, string>;
    selected: string;
  };
  projectCard: {
    technologiesByCategory: (title: string) => string;
  };
  stack: {
    categories: Record<string, string>;
  };
  publication: {
    projects: Record<"empty" | "unconfigured" | "error", string>;
    stack: Record<"empty" | "unconfigured" | "error", string>;
  };
  footer: { rights: string };
  home: {
    eyebrow: string;
    title: string;
    introduction: string;
    projectsAction: string;
    contactAction: string;
    selectedWork: string;
    selectedWorkDescription: string;
    allProjects: string;
    toolkit: string;
    toolkitDescription: string;
  };
  projects: { title: string; description: string };
  notFound: { title: string; description: string; home: string; projects: string };
  work: { types: { Website: string; App: string; Tool: string; Research: string }; previewSize: string; previewPage: string; previousPreview: string; nextPreview: string; homepage: string; selectorLabel: string; undated: string; desktop: string; mobile: string; source: string; visit: string; research: string; media: string; accomplishments: string; paper: string; slides: string };
  websites: {
    selectSite: (title: string) => string;
    previewTitle: (title: string) => string;
    linkOnly: string;
    unavailable: string;
  };
  about: { title: string; firstParagraph: string; secondParagraph: string; imageAlt: string };
  career: { title: string; years: string; mainTitle: string; mainSubtitle: string; intro: string };
  current: { title: string; since: (date: string) => string; background: string };
  og: { description: string };
};

export const copy = {
  en: {
    nav: { home: "Home", projects: "Work", about: "Experience", activity: "Activity" },
    metadata: {
      home: {
        title: "Massimo Stefan",
        description: "Software engineer building AI systems, agents, and reliable automation.",
      },
      projects: {
        title: "Work",
        description: "Selected websites and software projects by Massimo Stefan.",
      },
      about: {
        title: "Journey",
        description: "Explore Massimo Stefan’s software projects, research and professional experience.",
      },
      activity: {
        title: "Activity",
        description: "Follow Massimo Stefan’s engineering activity, AI usage and production delivery over time.",
      },
    },
    header: {
      spinLogo: "Spin the logo",
      homeLabel: "Massimo Stefan home",
      primaryNavigation: "Main navigation",
      navigationPreferences: "Navigation and preferences",
      portraitAlt: "Portrait of Massimo Stefan",
      themeToggle: "Toggle theme",
      openNavigation: "Open navigation",
      closeNavigation: "Close navigation",
      lightMode: "Light mode",
      darkMode: "Dark mode",
    },
    language: { label: "Language", select: "Select language", names: { en: "English", it: "Italiano" }, selected: "Selected" },
    projectCard: {
      technologiesByCategory: (title) => `${title} technologies grouped by category`,
    },
    stack: {
      categories: {
        'languages & markup': 'Languages & Markup',
        'frameworks & runtimes': 'Frameworks & Runtimes',
        'libraries': 'Libraries',
        'databases & storage': 'Databases & Storage',
        'cloud & infrastructure': 'Cloud & Infrastructure',
        'apis & protocols': 'APIs & Protocols',
        'development & ci/cd': 'Development & CI/CD',
        'monitoring & analytics': 'Monitoring & Analytics',
        'platforms & applications': 'Platforms & Applications',

        language: "Language",
        framework: "Framework",
        library: "Library",
        runtime: "Runtime",
        database: "Database",
        cloud: "Cloud",
        platform: "Infrastructure",
        infrastructure: "Infrastructure",
        saas: "Integration",
        integration: "Integration",
        cli: "CLI",
      },
    },
    publication: {
      projects: {
        empty: "No projects are currently approved for publication.",
        unconfigured: "Projects are unavailable because the publication source is not configured.",
        error: "Projects are temporarily unavailable because the publication source could not be loaded.",
      },
      stack: {
        empty: "No Stack items are currently available for publication.",
        unconfigured: "Stack is unavailable because the publication source is not configured.",
        error: "Stack is temporarily unavailable because the publication source could not be loaded.",
      },
    },
    footer: { rights: "All rights reserved." },
    home: {
      eyebrow: "Software Engineer",
      title: "Tell me about the problem. Let's figure out the solution together.",
      introduction: "I build websites, apps and AI systems. The upside of doing a bit of everything? I can see how the pieces fit together and make them work as a whole.",
      projectsAction: "Explore my journey",
      contactAction: "Let's talk",
      selectedWork: "Selected work",
      selectedWorkDescription: "A few projects that represent what I build.",
      allProjects: "View all projects",
      toolkit: "Toolkit",
      toolkitDescription: "Tools and technologies I use across my work.",
    },
    projects: { title: "My work", description: "Explore the projects, websites and tools I build." },
    notFound: { title: "This page isn't here.", description: "The link may be broken, or the page may have moved. You can head back home or explore my work.", home: "Go home", projects: "Explore projects" },
    work: { types: { Website: "Website", App: "App", Tool: "Tool", Research: "Research" }, previewSize: "Preview size", previewPage: "Preview page", previousPreview: "Previous preview", nextPreview: "Next preview", homepage: "Homepage", selectorLabel: "Choose a project", undated: "Undated", desktop: "Desktop", mobile: "Mobile", source: "Source code", visit: "Visit website", research: "Research & materials", media: "Media preview", accomplishments: "Accomplishments", paper: "Paper", slides: "Slides" },
    websites: {
      selectSite: (title) => `Select ${title}`,
      previewTitle: (title) => `Screenshot of ${title}`,
      linkOnly: "Explore the live website in a new tab.",
      unavailable: "Screenshot unavailable. You can still visit the website.",

    },
    about: {
      title: "Experience",
      firstParagraph: "I’m Massimo Stefan, a software engineer based in Italy. I build agents and automation that connect models to the tools and information people already use.",
      secondParagraph: "I prefer systems with one source of truth, deterministic automation where possible, human approval where it matters, and failures that are visible instead of silent. The point is not to add AI everywhere. It is to remove work without losing control.",
      imageAlt: "Massimo Stefan standing in an elevator, holding a laptop",
    },
    career: { title: "Career", years: "Calendar years", mainTitle: "Software Engineer", mainSubtitle: "AI systems and automation", intro: "Career mainline and job branches." },
    current: { title: "Currently", since: (date) => `since ${date}`, background: "Explore my background" },
    og: { description: "Software engineer building AI systems for real work." },
  },
  it: {
    nav: { home: "Home", projects: "Lavori", about: "Esperienza", activity: "Attività" },
    metadata: {
      home: {
        title: "Massimo Stefan",
        description: "Sviluppatore software: sistemi di IA, agenti e automazioni affidabili.",
      },
      projects: {
        title: "Lavori",
        description: "Siti web e progetti software selezionati di Massimo Stefan.",
      },
      about: {
        title: "Percorso",
        description: "Esplora i progetti software, la ricerca e le esperienze professionali di Massimo Stefan.",
      },
      activity: {
        title: "Attività",
        description: "Segui nel tempo lo sviluppo software, l’uso dell’IA e i rilasci in produzione di Massimo Stefan.",
      },
    },
    header: {
      spinLogo: "Fai girare il logo",
      homeLabel: "Home di Massimo Stefan",
      primaryNavigation: "Navigazione principale",
      navigationPreferences: "Navigazione e preferenze",
      portraitAlt: "Ritratto di Massimo Stefan",
      themeToggle: "Cambia tema",
      openNavigation: "Apri navigazione",
      closeNavigation: "Chiudi navigazione",
      lightMode: "Tema chiaro",
      darkMode: "Tema scuro",
    },
    language: { label: "Lingua", select: "Seleziona lingua", names: { en: "English", it: "Italiano" }, selected: "Selezionata" },
    projectCard: {
      technologiesByCategory: (title) => `Tecnologie di ${title} raggruppate per categoria`,
    },
    stack: {
      categories: {
        'languages & markup': 'Linguaggi e markup',
        'frameworks & runtimes': 'Framework e runtime',
        'libraries': 'Librerie',
        'databases & storage': 'Dati e storage',
        'cloud & infrastructure': 'Cloud e infrastruttura',
        'apis & protocols': 'API e protocolli',
        'development & ci/cd': 'Sviluppo, test e CI',
        'monitoring & analytics': 'Monitoraggio e analytics',
        'platforms & applications': 'Piattaforme e applicazioni',

        language: "Linguaggio",
        framework: "Framework",
        library: "Libreria",
        runtime: "Runtime",
        database: "Database",
        cloud: "Cloud",
        platform: "Infrastruttura",
        infrastructure: "Infrastruttura",
        saas: "Integrazione",
        integration: "Integrazione",
        cli: "CLI",
      },
    },
    publication: {
      projects: {
        empty: "Nessun progetto è attualmente approvato per la pubblicazione.",
        unconfigured: "I progetti non sono disponibili perché la fonte di pubblicazione non è configurata.",
        error: "I progetti non sono temporaneamente disponibili perché la fonte di pubblicazione non può essere caricata.",
      },
      stack: {
        empty: "Nessun elemento dello Stack è attualmente disponibile per la pubblicazione.",
        unconfigured: "Lo Stack non è disponibile perché la fonte di pubblicazione non è configurata.",
        error: "Lo Stack non è temporaneamente disponibile perché la fonte di pubblicazione non può essere caricata.",
      },
    },
    footer: { rights: "Tutti i diritti riservati." },
    home: {
      eyebrow: "Sviluppatore software",
      title: "Raccontami il problema. Alla soluzione ci pensiamo insieme.",
      introduction: "Sviluppo siti, applicazioni e sistemi di intelligenza artificiale. Il vantaggio di sapere fare un po’ di tutto? Posso capire come collegarli e costruire una soluzione che funzioni nel suo insieme.",
      projectsAction: "Esplora il mio percorso",
      contactAction: "Parliamone",
      selectedWork: "Lavori selezionati",
      selectedWorkDescription: "Alcuni progetti rappresentativi di ciò che realizzo.",
      allProjects: "Tutti i progetti",
      toolkit: "Strumenti",
      toolkitDescription: "Strumenti e tecnologie che uso nel mio lavoro.",
    },
    projects: { title: "I miei lavori", description: "Esplora i progetti, i siti web e gli strumenti che realizzo." },
    notFound: { title: "Questa pagina non c’è.", description: "Il link potrebbe essere errato o la pagina potrebbe essere stata spostata. Puoi tornare alla home o esplorare i miei lavori.", home: "Torna alla home", projects: "Esplora i progetti" },
    work: { types: { Website: "Sito web", App: "App", Tool: "Strumento", Research: "Ricerca" }, previewSize: "Dimensione anteprima", previewPage: "Pagina anteprima", previousPreview: "Anteprima precedente", nextPreview: "Anteprima successiva", homepage: "Pagina iniziale", selectorLabel: "Scegli un progetto", undated: "Senza data", desktop: "Desktop", mobile: "Mobile", source: "Codice sorgente", visit: "Visita il sito", research: "Ricerca e materiali", media: "Anteprima multimediale", accomplishments: "Risultati", paper: "Paper", slides: "Slide" },
    websites: {
      selectSite: (title) => `Seleziona ${title}`,
      previewTitle: (title) => `Screenshot di ${title}`,
      linkOnly: "Esplora il sito live in una nuova scheda.",
      unavailable: "Screenshot non disponibile. Puoi comunque visitare il sito.",

    },
    about: {
      title: "Esperienza",
      firstParagraph: "Sono Massimo Stefan, sviluppatore software in Italia. Creo agenti e automazioni che collegano i modelli agli strumenti e alle informazioni già usati dalle persone.",
      secondParagraph: "Preferisco sistemi con un'unica fonte di verità, automazione deterministica dove possibile, approvazione umana dove conta e problemi visibili anziché silenziosi. Il punto non è mettere l'IA ovunque: è eliminare lavoro senza perdere il controllo.",
      imageAlt: "Massimo Stefan in ascensore con un laptop in mano",
    },
    career: { title: "Percorso", years: "Anni del calendario", mainTitle: "Sviluppatore software", mainSubtitle: "Sistemi di IA e automazione", intro: "Percorso professionale e rami delle esperienze." },
    current: { title: "Attualmente", since: (date) => `dal ${date}`, background: "Scopri il mio percorso" },
    og: { description: "Sviluppatore software: sistemi di IA per il lavoro reale." },
  },
} satisfies Record<Locale, SiteCopy>;

export function getCopy(locale: Locale): SiteCopy {
  return copy[locale];
}

export function projectPublicationMessage(
  locale: Locale,
  status: keyof SiteCopy["publication"]["projects"],
) {
  return getCopy(locale).publication.projects[status];
}

export function stackPublicationMessage(
  locale: Locale,
  status: keyof SiteCopy["publication"]["stack"],
) {
  return getCopy(locale).publication.stack[status];
}
