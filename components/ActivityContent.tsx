"use client";

import { useState } from "react";
import Link from "next/link";
import { localizedPath } from "@/lib/i18n/routing";
import type { ActivityData, DeliveryPoint } from "@/lib/activityData";
import type { Locale } from "@/lib/i18n/config";
import { formatActivityNumber } from "@/lib/activityFormat";
import styles from "./ActivityContent.module.css";

type Point = { date: string; value: number | null };
const total = (values: (number | null)[]) =>
  values.every((value) => value === null)
    ? null
    : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);

function Chart({
  points,
  cumulative,
  locale,
  label,
  logarithmic = false,
}: {
  points: Point[];
  cumulative?: boolean;
  locale: Locale;
  label: string;
  logarithmic?: boolean;
}) {
  const format = (value: number) => formatActivityNumber(value, locale, true, value < 1 ? 2 : 1);
  const datedPoints: Point[] = [];
  for (const point of points) {
    const previous = datedPoints.at(-1);
    if (previous && point.date.length === 7 && previous.date.length === 7) {
      const next = new Date(`${previous.date}-01T00:00:00Z`);
      next.setUTCMonth(next.getUTCMonth() + 1);
      while (next.toISOString().slice(0, 7) < point.date) {
        datedPoints.push({ date: next.toISOString().slice(0, 7), value: null });
        next.setUTCMonth(next.getUTCMonth() + 1);
      }
    }
    if (previous && point.date.length === 10 && previous.date.length === 10) {
      let next = Date.parse(`${previous.date}T00:00:00Z`) + 86400000;
      const end = Date.parse(`${point.date}T00:00:00Z`);
      while (next < end) {
        datedPoints.push({
          date: new Date(next).toISOString().slice(0, 10),
          value: null,
        });
        next += 86400000;
      }
    }
    datedPoints.push(point);
  }
  let running = 0;
  const rows = datedPoints.map((point) => ({
    ...point,
    value:
      cumulative && point.value !== null
        ? (running += point.value)
        : point.value,
  }));
  const max = Math.max(0, ...rows.map((point) => point.value ?? 0)) || 1;
  const positions = rows.map((point, index) => ({
    ...point,
    x: rows.length === 1 ? 150 : (300 * index) / (rows.length - 1),
    y:
      100 -
      100 *
        (logarithmic
          ? Math.log1p(point.value ?? 0) / Math.log1p(max)
          : (point.value ?? 0) / max),
  }));
  const path = positions
    .map((point, index) =>
      point.value === null
        ? ""
        : `${index === 0 || positions[index - 1].value === null ? "M" : "L"}${point.x} ${point.y}`,
    )
    .join(" ");
  const date = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      month: "short",
      ...(value.length > 7 ? { day: "numeric" } : {}),
      timeZone: "UTC",
    }).format(
      new Date(`${value.length === 7 ? `${value}-01` : value}T00:00:00Z`),
    );
  if (rows.every((point) => point.value === null)) {
    return (
      <p className={styles.note}>
        {locale === "it" ? "Storico non disponibile" : "History unavailable"}
      </p>
    );
  }
  return (
    <div className={styles.chart}>
      {logarithmic && (
        <p className={styles.small}>
          {locale === "it"
            ? "Scala logaritmica · minuti"
            : "Logarithmic scale · minutes"}
        </p>
      )}
      <div className={styles.graph}>
        <div className={styles.ticks}>
          <span>{format(max)}</span>
          <span>0</span>
        </div>
        <div>
          <svg
            viewBox="0 0 300 100"
            preserveAspectRatio="none"
            role="img"
            aria-label={`${label}. ${rows.map((point) => `${point.date} ${point.value === null ? (locale === "it" ? "non disponibile" : "unavailable") : format(point.value)}`).join(", ")}`}
          >
            <path
              d="M0 0H300 M0 50H300 M0 100H300"
              stroke="var(--surface-border)"
              fill="none"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={path}
              stroke="currentColor"
              className="text-accent"
              strokeWidth="2"
              fill="none"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {positions
              .filter((point) => point.value !== null)
              .map((point) => (
                <circle
                  key={point.date}
                  cx={point.x}
                  cy={point.y}
                  r="2"
                  fill="currentColor"
                  className="text-accent"
                />
              ))}
          </svg>
          <div className={styles.axis}>
            {rows.length > 0 && (
              <>
                <span>{date(rows[0].date)}</span>
                <span>{date(rows[Math.floor(rows.length / 2)].date)}</span>
                <span>{date(rows[rows.length - 1].date)}</span>
              </>
            )}
          </div>
        </div>
      </div>
      <details>
        <summary>{locale === "it" ? "Mostra i valori" : "Show values"}</summary>
        <table>
          <tbody>
            {rows.map((point) => (
              <tr key={point.date}>
                <th scope="row">{point.date}</th>
                <td>
                  {point.value === null
                    ? "—"
                    : formatActivityNumber(point.value, locale, false, 2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

export function ActivityContent({
  data,
  locale,
  now = data.generatedAt,
}: {
  data: ActivityData;
  locale: Locale;
  now?: string;
}) {
  const it = locale === "it";
  const t = (en: string, italian: string) => (it ? italian : en);
  const years = [
    ...new Set(
      [...data.engineering, ...data.agents].map((row) => row.month.slice(0, 4)),
    ),
  ].sort();
  const [year, setYear] = useState(years.at(-1) ?? data.through.slice(0, 4));
  const [cumulative, setCumulative] = useState(false);
  const [service, setService] = useState<"website" | "notion">("website");
  const engineering = data.engineering.filter((row) =>
    row.month.startsWith(year),
  );
  const agents = data.agents.filter((row) => row.month.startsWith(year));
  const delivery = data.services[service];
  const months = delivery.providerMonths.filter((row) =>
    row.month.startsWith(year),
  );
  const daily = delivery.daily.filter((row) => row.date.startsWith(year));
  const current = daily.at(-1);
  const format = (value: number | null, compact = true) => formatActivityNumber(value, locale, compact);
  const date = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
  const card = (
    title: string,
    value: string,
    context: string,
    points?: Point[],
    running = cumulative,
    logarithmic = false,
  ) => (
    <section className={styles.card}>
      <h3>{title}</h3>
      <p className={styles.value}>{value}</p>
      <p className={styles.small}>{context}</p>
      {points && (
        <Chart
          points={points}
          cumulative={running}
          locale={locale}
          label={title}
          logarithmic={logarithmic}
        />
      )}
    </section>
  );
  const metric = (key: keyof DeliveryPoint, divide = 1): Point[] =>
    daily.map((row) => ({
      date: row.date,
      value:
        typeof row[key] === "number" ? (row[key] as number) / divide : null,
    }));
  const lead = current?.leadTimeSeconds ?? null;
  const coverage90 = year === data.through.slice(0, 4) ? delivery.current90 : null;
  const duration = (seconds: number | null) => {
    if (seconds === null) return "—";
    const rounded = Math.round(seconds);
    if (rounded >= 3600)
      return `${Math.floor(rounded / 3600)}h ${Math.floor((rounded % 3600) / 60)}m`;
    return `${Math.floor(rounded / 60)}m ${rounded % 60}s`;
  };
  const stale =
    Date.parse(now) - Date.parse(`${data.through}T23:59:59Z`) > 2 * 86400000;
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{t("Activity", "Attività")}</h1>
        <p>
          {t(
            "How my work evolves, from building with AI to shipping production software.",
            "Come evolve il mio lavoro, dallo sviluppo con l’AI al rilascio di software in produzione.",
          )}
        </p>
        <p className={styles.small}>
          {t("Data through", "Dati fino al")} {date(data.through)} ·{" "}
          {t("Updated", "Aggiornato il")} {date(data.generatedAt)}
          {stale && ` · ${t("Update overdue", "Aggiornamento in ritardo")}`}
        </p>
      </header>
      <section>
        <div className={styles.heading}>
          <h2>{t("Engineering", "Sviluppo")}</h2>
          <div
            className={styles.controls}
            role="group"
            aria-label={t("Chart view", "Vista dei grafici")}
          >
            {[false, true].map((value) => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={cumulative === value}
                onClick={() => setCumulative(value)}
              >
                {value
                  ? t("Cumulative", "Cumulativa")
                  : t("Monthly", "Mensile")}
              </button>
            ))}
          </div>
          {years.length > 1 && (
            <label className={styles.year}>
              {t("Year", "Anno")}
              <select
                value={year}
                onChange={(event) => setYear(event.target.value)}
              >
                {years.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className={styles.grid}>
          {card(
            t("Pull requests merged", "Pull request integrate"),
            format(total(engineering.map((row) => row.merged))),
            `${format(total(engineering.map((row) => row.publicMerged)))} ${t("across public repositories", "su repository pubblici")} · ${format(total(engineering.map((row) => row.opened)))} ${t("opened", "aperte")}`,
            engineering.map((row) => ({ date: row.month, value: row.merged })),
          )}
          {card(
            t("Lines changed", "Righe modificate"),
            format(
              total(engineering.map((row) => row.additions + row.deletions)),
            ),
            `+${format(total(engineering.map((row) => row.additions)), false)} · −${format(total(engineering.map((row) => row.deletions)), false)}`,
            engineering.map((row) => ({
              date: row.month,
              value: row.additions + row.deletions,
            })),
          )}
        </div>
      </section>
      <section>
        <div className={styles.heading}>
          <h2>{t("Working with AI", "Lavorare con l’AI")}</h2>
        </div>
        <div className={styles.grid}>
          {card(
            t("Codex tokens", "Token Codex"),
            format(total(agents.map((row) => row.codexTokens))),
            t(
              "Recorded input and output, including cached context",
              "Input e output registrati, incluso il contesto in cache",
            ),
            agents.map((row) => ({ date: row.month, value: row.codexTokens })),
          )}
          {card(
            t("Agent and review threads", "Thread di agenti e revisioni"),
            format(total(agents.map((row) => row.agentThreads))),
            `${format(total(agents.map((row) => row.mainThreads)))} ${t("main threads", "thread principali")}`,
            agents.map((row) => ({ date: row.month, value: row.agentThreads })),
          )}
          {card(
            t("Claude Code tokens", "Token Claude Code"),
            format(total(agents.map((row) => row.claudeTokens))),
            `${format(total(agents.map((row) => row.claudeSessions)))} ${t("recorded sessions", "sessioni registrate")}`,
            agents.map((row) => ({ date: row.month, value: row.claudeTokens })),
          )}
          {card(
            t("Recent Codex activity", "Attività Codex recente"),
            format(data.recentCodex?.tokens ?? null),
            data.recentCodex
              ? `${t("Last 24 hours, observed", "Ultime 24 ore, osservate il")} ${date(data.recentCodex.observedAt)}`
              : t("Telemetry unavailable", "Telemetria non disponibile"),
            data.recentCodex?.daily
              ?.slice(-7)
              .map((row) => ({ date: row.date, value: row.tokens })),
            false,
          )}
        </div>
        <h3 className="mt-6 text-sm font-semibold">
          {t("Model evolution", "Evoluzione dei modelli")}
        </h3>
        <div className={styles.models}>
          {agents
            .filter(
              (row, index) =>
                row.model && row.model !== agents[index - 1]?.model,
            )
            .map((row) => (
              <div key={row.month} className={styles.model}>
                <span className={styles.small}>{row.month}</span>
                <strong>{row.model}</strong>
              </div>
            ))}
        </div>
      </section>
      <section>
        <div className={styles.heading}>
          <h2>{t("Production delivery", "Rilasci in produzione")}</h2>
          <div
            className={styles.controls}
            role="group"
            aria-label={t("Production service", "Servizio in produzione")}
          >
            {(["website", "notion"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={service === value}
                onClick={() => setService(value)}
              >
                {value === "website" ? t("Website", "Sito web") : "Notion OS"}
              </button>
            ))}
          </div>
        </div>
        <p className={styles.small}>
          {t(
            "Daily rolling 30-day observations. Missing observations appear as gaps.",
            "Osservazioni giornaliere su finestre mobili di 30 giorni. Le osservazioni mancanti sono interruzioni nel grafico.",
          )}
          {current &&
            ` ${t("Latest observation", "Ultima osservazione")} ${date(current.date)}.`}
        </p>
        <div className={`${styles.grid} mt-4`}>
          {card(
            t("Deployment frequency", "Frequenza dei rilasci"),
            current?.frequencyPerDay == null ? "—" : `${formatActivityNumber(current.frequencyPerDay, locale, false, 2)} ${t("/ day", "/ giorno")}`,
            `${format(current?.deployments ?? null)} ${t("confirmed releases in the selected 30-day window", "rilasci confermati nella finestra di 30 giorni selezionata")}`,
            metric("frequencyPerDay"),
            false,
          )}
          {card(
            t("Median change lead time", "Tempo mediano commit–produzione"),
            duration(lead),
            `${format(current?.changes ?? null)} ${t("main-branch commits", "commit sul ramo principale")}`,
            metric("leadTimeSeconds", 60),
            false,
            true,
          )}
          {card(
            t("Successful deployment records", "Rilasci completati"),
            format(total(months.map((row) => row.ready))),
            t(
              "OpenShip ready attempts by month",
              "Tentativi OpenShip pronti per mese",
            ),
            months.map((row) => ({ date: row.month, value: row.ready })),
            false,
          )}
          {card(
            t(
              "Deployment attempt failure rate",
              "Tasso di tentativi di rilascio falliti",
            ),
            months.length && months.at(-1)!.ready + months.at(-1)!.failed > 0
              ? `${format((100 * months.at(-1)!.failed) / (months.at(-1)!.ready + months.at(-1)!.failed))}%`
              : "—",
            t(
              "Failed / completed attempts, excluding canceled attempts",
              "Falliti / completati, esclusi i tentativi annullati",
            ),
            months.map((row) => ({
              date: row.month,
              value:
                row.ready + row.failed
                  ? (100 * row.failed) / (row.ready + row.failed)
                  : null,
            })),
            false,
          )}
          {card(
            t(
              "Production change failure rate",
              "Tasso di modifiche che causano incidenti",
            ),
            current?.changeFailureRate == null
              ? t("Unavailable", "Non disponibile")
              : `${format(current.changeFailureRate * 100)}%`,
            `${format(current?.classified ?? null)} / ${format(current?.deployments ?? null)} ${t("releases classified in the 30-day window", "rilasci classificati nella finestra di 30 giorni")}${coverage90 ? ` · ${format(coverage90.classified)} / ${format(coverage90.deployments)} ${t("over 90 days", "in 90 giorni")}` : ""}`,
            daily.some((row) => row.changeFailureRate !== null)
              ? metric("changeFailureRate", 0.01)
              : undefined,
            false,
          )}
          {card(
            t(
              "Failed deployment recovery time",
              "Tempo di ripristino dopo un rilascio fallito",
            ),
            current?.recoveryTimeSeconds == null
              ? t("Unavailable", "Non disponibile")
              : duration(current.recoveryTimeSeconds),
            t(
              "Requires classified incident and recovery evidence",
              "Richiede evidenze di incidente e ripristino classificati",
            ),
            daily.some((row) => row.recoveryTimeSeconds !== null)
              ? metric("recoveryTimeSeconds", 60)
              : undefined,
            false,
          )}
        </div>
      </section>
      <details className={styles.methods}>
        <summary>
          {t(
            "Data sources, coverage and daily updates",
            "Fonti, copertura e aggiornamenti giornalieri",
          )}
        </summary>
        <p>
          {t(
            "GitHub counts include public and private repositories as aggregates. Changed lines include generated files and documentation. Current months are partial.",
            "I conteggi GitHub includono repository pubblici e privati in forma aggregata. Le righe modificate includono file generati e documentazione. I mesi correnti sono parziali.",
          )}
        </p>
        <p>
          {t("Agent history through", "Storico degli agenti fino al")}{" "}
          {date(data.historicalThrough)}{" "}
          {t(
            "comes from local session records. Later points count recorded telemetry events. Cached input is included in token totals. Missing source coverage stays unavailable.",
            "proviene dai registri locali delle sessioni. I punti successivi contano gli eventi di telemetria registrati. I token includono l’input in cache. La copertura mancante resta non disponibile.",
          )}{" "}
          {format(data.unallocatedCodexTokens)}{" "}
          {t(
            "Codex tokens could not be attributed consistently to calendar months.",
            "token Codex non sono stati attribuiti in modo coerente ai mesi.",
          )}
        </p>
        <p>
          {t(
            "Delivery metrics come from the production observer and OpenShip. Change lead time measures commits reaching confirmed production. Deployment attempt failures and production incidents have separate evidence. Daily snapshots preserve history beyond monitoring retention; each page load reads the latest published snapshot.",
            "Le metriche di rilascio provengono dall’osservatore di produzione e da OpenShip. Il lead time misura il tempo dei commit fino alla produzione confermata. Tentativi di rilascio falliti e incidenti di produzione hanno evidenze distinte. Le istantanee giornaliere conservano lo storico oltre la durata della telemetria; ogni caricamento legge l’ultima istantanea pubblicata.",
          )}
        </p>
      </details>
    </div>
  );
}

export function ActivitySummary({
  data,
  locale,
}: {
  data: ActivityData;
  locale: Locale;
}) {
  const it = locale === "it";
  const metrics = [
    {
      title: it ? "Pull request integrate" : "Pull requests merged",
      points: data.engineering.map((row) => ({
        date: row.month,
        value: row.merged,
      })),
    },
    {
      title: it ? "Righe modificate" : "Lines changed",
      points: data.engineering.map((row) => ({
        date: row.month,
        value: row.additions + row.deletions,
      })),
    },
    {
      title: it ? "Token Codex" : "Codex tokens",
      points: data.agents.map((row) => ({
        date: row.month,
        value: row.codexTokens,
      })),
    },
  ];
  return (
    <section
      aria-labelledby="activity-summary-heading"
      className="col-span-full min-w-0"
    >
      <div className={styles.heading}>
        <h2 id="activity-summary-heading">
          {it ? "Sviluppo in pubblico" : "Building in public"}
        </h2>
        <Link href={localizedPath(locale, "/activity")} className="text-sm">
          {it ? "Esplora l’attività" : "Explore my activity"} ↗
        </Link>
      </div>
      <div className={styles.summaryGrid}>
        {metrics.map((metric) => (
          <div key={metric.title} className={styles.card}>
            <h3>{metric.title}</h3>
            <p className={styles.value}>
              {formatActivityNumber(total(metric.points.map((point) => point.value)), locale)}
            </p>
            <Chart
              points={metric.points}
              cumulative
              locale={locale}
              label={metric.title}
            />
          </div>
        ))}
      </div>
      <p className={styles.note}>
        {it ? "Storico registrato fino al" : "Recorded history through"}{" "}
        {data.through}
      </p>
    </section>
  );
}
