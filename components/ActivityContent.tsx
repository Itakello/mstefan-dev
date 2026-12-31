"use client";

import { useState, type PointerEvent } from "react";
import Link from "next/link";
import { localizedPath } from "@/lib/i18n/routing";
import { activityYears, type ActivityViewData, type ActivityViewPoint } from "@/lib/activityData";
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
  unit = "",
}: {
  points: Point[];
  cumulative?: boolean;
  locale: Locale;
  label: string;
  unit?: string;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const format = (value: number) =>
    formatActivityNumber(value, locale, true, value < 1 ? 2 : 1);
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
    y: 100 - 100 * ((point.value ?? 0) / max),
  }));
  const known = positions.flatMap((point, index) => point.value === null ? [] : [index]);
  const active = selected === null ? undefined : positions[selected];
  const selectAtPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const index = Math.round(((event.clientX - rect.left) / rect.width) * (positions.length - 1));
    setSelected(positions[index]?.value != null ? index : null);
  };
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
      <div className={styles.graph}>
        <div className={styles.ticks}>
          <span>{format(max)}</span>
          <span>0</span>
        </div>
        <div>
          <div
            className={styles.plot}
            role="group"
            tabIndex={0}
            aria-label={`${label}. ${locale === "it" ? "Usa le frecce per esplorare i valori" : "Use arrow keys to explore values"}`}
            onFocus={() => setSelected(index => index ?? known[0])}
            onBlur={() => setSelected(null)}
            onPointerMove={selectAtPointer}
            onPointerLeave={(event) => { if (event.pointerType !== "touch") setSelected(null); }}
            onPointerDown={selectAtPointer}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setSelected(null);
                return;
              }
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const offset = selected === null ? -1 : known.indexOf(selected);
              if (event.key === "Home") setSelected(known[0]);
              else if (event.key === "End") setSelected(known.at(-1)!);
              else if (event.key === "ArrowLeft") setSelected(known[Math.max(0, offset - 1)]);
              else setSelected(known[Math.min(known.length - 1, offset + 1)]);
            }}
          >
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
              {active?.value != null && (
                <>
                  <path d={`M${active.x} 0V100`} stroke="currentColor" strokeDasharray="3 3" className={styles.guide} vectorEffect="non-scaling-stroke" />
                  <circle cx={active.x} cy={active.y} r="4" fill="currentColor" className="text-accent" />
                </>
              )}
            </svg>
            {active?.value != null && (
              <div
                role="status"
                className={styles.tooltip}
                style={{ left: `clamp(2.8rem, ${active.x / 3}%, calc(100% - 2.8rem))`, top: `${active.y}%` }}
                data-below={active.y < 35}
              >
                <span>{date(active.date)}</span>
                <strong>{format(active.value)}{unit}</strong>
              </div>
            )}
          </div>
          <div className={styles.axis}>
            {[
              ...new Set([
                0,
                Math.floor((rows.length - 1) / 2),
                rows.length - 1,
              ]),
            ].map((index) => (
              <span key={index}>{date(rows[index].date)}</span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ActivityContent({
  data,
  locale,
  now = data.generatedAt,
}: {
  data: ActivityViewData;
  locale: Locale;
  now?: string;
}) {
  const it = locale === "it";
  const t = (en: string, italian: string) => (it ? italian : en);
  const years = activityYears(data);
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
  const format = (value: number | null, compact = true) =>
    formatActivityNumber(value, locale, compact);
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
    unit = "",
  ) => (
    <section className={styles.card} data-translation-card>
      <h3>{title}</h3>
      <p className={styles.value}>{value}</p>
      <p className={styles.small}>{context}</p>
      {points && (
        <Chart
          points={points}
          cumulative={running}
          locale={locale}
          label={title}
          unit={unit}
        />
      )}
    </section>
  );
  const metric = (key: keyof ActivityViewPoint, divide = 1): Point[] =>
    daily.map((row) => ({
      date: row.date,
      value:
        typeof row[key] === "number" ? (row[key] as number) / divide : null,
    }));
  const coverage90 =
    year === data.through.slice(0, 4) ? delivery.current90 : null;
  const failureRate =
    current?.changeFailureRate ?? current?.classifiedChangeFailureRate ?? null;
  const failurePoints = daily.map((row) => ({
    date: row.date,
    value:
      row.changeFailureRate == null && row.classifiedChangeFailureRate == null
        ? null
        : 100 * (row.changeFailureRate ?? row.classifiedChangeFailureRate!),
  }));
  const failureContext = `${format(current?.classified ?? null)} / ${format(current?.deployments ?? null)} ${t("releases classified in the 30-day window", "rilasci classificati nella finestra di 30 giorni")}${coverage90 ? ` · ${format(coverage90.classified)} / ${format(coverage90.deployments)} ${t("over 90 days", "in 90 giorni")}` : ""}`;
  const recoveryKnown =
    current?.classified != null &&
    (current.deployments ?? 0) > 0 &&
    current.classified === current.deployments;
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
          <h2>{t("Engineering output", "Risultati dello sviluppo")}</h2>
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
          <h2>{t("AI usage", "Uso dell’AI")}</h2>
        </div>
        <div className={styles.grid}>
          {card(
            t("Codex tokens", "Token Codex"),
            format(total(agents.map((row) => row.codexTokens))),
            t(
              "Recorded input and output, including cached context",
              "Input e output registrati, incluso il contesto in cache",
            ) +
              (data.recentCodex
                ? ` · ${t("Latest 24 hours", "Ultime 24 ore")}: ${format(data.recentCodex.tokens)} (${date(data.recentCodex.observedAt)})`
                : ""),
            agents.map((row) => ({ date: row.month, value: row.codexTokens })),
          )}
          {card(
            t("Agent and review threads", "Thread di agenti e revisioni"),
            format(total(agents.map((row) => row.agentThreads))),
            `${format(total(agents.map((row) => row.mainThreads)))} ${t("main threads", "thread principali")}`,
            agents.map((row) => ({ date: row.month, value: row.agentThreads })),
          )}
        </div>
      </section>
      <section>
        <div className={styles.heading}>
          <h2>{t("Production reliability", "Affidabilità in produzione")}</h2>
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
            formatActivityNumber(current?.frequencyPerDay ?? null, locale, false, 2),
            t("Confirmed production releases per day · Rolling 30 days", "Rilasci confermati in produzione al giorno · Finestra mobile di 30 giorni") +
              ` · ${format(total(months.map((row) => row.ready)))} ${t("OpenShip ready records this year", "tentativi OpenShip pronti quest’anno")}`,
            metric("frequencyPerDay"),
            false,
            t("/day", "/giorno"),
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
            "%",
          )}
          {card(
            t(
              "Observed release failure rate",
              "Tasso di fallimento dei rilasci osservati",
            ),
            failureRate === null
              ? t("Awaiting outcomes", "In attesa degli esiti")
              : `${format(failureRate * 100)}%`,
            (failureRate === null
              ? ""
              : `${t("Of classified releases", "Dei rilasci classificati")} · `) +
              failureContext +
              (failureRate === null &&
              coverage90?.classifiedChangeFailureRate != null
                ? ` · ${t("90-day classified rate", "Tasso sui classificati in 90 giorni")}: ${format(coverage90.classifiedChangeFailureRate * 100)}%`
                : ""),
            failurePoints.some((row) => row.value !== null)
              ? failurePoints
              : undefined,
            false,
            "%",
          )}
          {card(
            t(
              "Failed deployment recovery time",
              "Tempo di ripristino dopo un rilascio fallito",
            ),
            current?.recoveryTimeSeconds == null
              ? recoveryKnown && failureRate === 0
                ? t("No classified failures", "Nessun fallimento classificato")
                : current?.recoveries === 0
                  ? t("No observed recovery", "Nessun ripristino osservato")
                  : t("Awaiting outcomes", "In attesa degli esiti")
              : duration(current.recoveryTimeSeconds),
            `${format(current?.recoveries ?? null)} ${t("observed recoveries in the 30-day window", "ripristini osservati nella finestra di 30 giorni")} · ` +
              t(
                "Recovery is measured after a verified deployment-time check failure. Unclassified releases leave the outcome unknown.",
                "Il ripristino è misurato dopo il fallimento verificato di un controllo al rilascio. Gli esiti non classificati restano sconosciuti.",
              ),
            daily.some((row) => row.recoveryTimeSeconds !== null)
              ? metric("recoveryTimeSeconds", 60)
              : undefined,
            false,
            " min",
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
            "Production metrics use OpenShip records and verified deployment-time health checks. Change outcomes require evidence tied to the exact release. Wider production incidents require linked incident evidence. Daily snapshots preserve history beyond monitoring retention.",
            "Le metriche di produzione usano i registri OpenShip e controlli di salute verificati al rilascio. Gli esiti richiedono evidenze associate al rilascio preciso. Gli incidenti di produzione più ampi richiedono evidenze collegate. Le istantanee giornaliere conservano lo storico oltre la durata della telemetria.",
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
  data: ActivityViewData;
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
              {formatActivityNumber(
                total(metric.points.map((point) => point.value)),
                locale,
              )}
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
        <time data-translation-anchor className="inline-block" dateTime={data.through}>{data.through}</time>
      </p>
    </section>
  );
}
