import type { Metadata } from 'next';
import Link from 'next/link';
import { cafe, policies } from './policy';

const urls = { id: '/privacy', en: '/privacy?lang=en' } as const;
const analyticsPolicy = 'https://policies.google.com/technologies/partner-sites';
type Props = { searchParams: Promise<{ lang?: string | string[] }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const locale = (await searchParams).lang === 'en' ? 'en' : 'id';
  const policy = policies[locale];
  return {
    title: `${policy.title} | ${cafe.name}`,
    description: policy.intro,
    alternates: { canonical: urls[locale], languages: { id: urls.id, en: urls.en, 'x-default': urls.id } },
    robots: { index: true, follow: true },
    openGraph: {
      title: `${policy.title} | ${cafe.name}`,
      description: policy.intro,
      url: urls[locale],
      locale: locale === 'id' ? 'id_ID' : 'en_NZ',
      type: 'website',
    },
  };
}

export default async function PrivacyPage({ searchParams }: Props) {
  const locale = (await searchParams).lang === 'en' ? 'en' : 'id';
  const policy = policies[locale];
  return (
    <main lang={locale} className="brew-guest min-h-screen">
      <header className="brew-guest-chrome border-b border-gray-200">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-5 md:px-8">
          <div>
            <p className="text-lg font-extrabold tracking-tight text-gray-950">{cafe.name}</p>
            <address className="mt-1 text-sm not-italic text-gray-700">{cafe.address}</address>
          </div>
          <nav aria-label={policy.language} className="flex flex-wrap gap-2">
            <Link href={urls.id} hrefLang="id" lang="id" aria-current={locale === 'id' ? 'page' : undefined}
              className="brew-rail-link flex min-h-11 items-center px-3">Bahasa Indonesia</Link>
            <Link href={urls.en} hrefLang="en" lang="en" aria-current={locale === 'en' ? 'page' : undefined}
              className="brew-rail-link flex min-h-11 items-center px-3">English</Link>
          </nav>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-5 py-10 md:px-8 md:py-14">
        <div className="max-w-[72ch] space-y-4">
          <h1 className="brew-display text-4xl text-gray-950 sm:text-5xl">{policy.title}</h1>
          <p className="text-sm font-semibold text-gray-700"><time dateTime={cafe.updated}>{policy.updated}</time> · BrewPoint POS &amp; WhatsApp</p>
          <p className="text-lg leading-relaxed text-gray-800">{policy.intro}</p>
        </div>

        <div className="mt-10 grid items-start gap-7 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-12">
          <nav aria-label={policy.contents} className="brew-panel rounded-xl p-4">
            <h2 className="mb-2 font-semibold text-gray-950">{policy.contents}</h2>
            <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1">
              {policy.sections.map(section => <li key={section.id}>
                <a href={`#${section.id}`} className="flex min-h-11 items-center rounded-md px-2 text-sm font-semibold text-[var(--accent-strong)] hover:underline">
                  {section.title}
                </a>
              </li>)}
            </ul>
          </nav>

          <article className="max-w-[79ch] min-w-0 space-y-8">
            {policy.sections.map(section => (
              <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`}
                className="scroll-mt-5 space-y-3 border-t border-gray-200 pt-6">
                <h2 id={`${section.id}-title`} className="text-xl font-extrabold tracking-tight text-gray-950 sm:text-2xl">{section.title}</h2>
                {section.table && <p className="leading-relaxed text-gray-800">{section.paragraphs[0]}</p>}
                {section.table && <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                  <table aria-labelledby={`${section.id}-title`} className="w-full table-fixed border-collapse text-left text-sm leading-relaxed">
                    <thead className="bg-gray-100 text-gray-950">
                      <tr>{section.table.headings.map(label => <th key={label} scope="col" className="p-3 sm:px-4">{label}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                      {section.table.rows.map(([record, period]) => <tr key={record} className="align-top">
                        <th scope="row" className="break-words p-3 font-semibold text-gray-950 sm:px-4">{record}</th>
                        <td className="break-words p-3 text-gray-800 sm:px-4">{period}</td>
                      </tr>)}
                    </tbody>
                  </table>
                </div>}
                {(section.table ? section.paragraphs.slice(1) : section.paragraphs).map(paragraph => <p key={paragraph} className="leading-relaxed text-gray-800">{paragraph}</p>)}
                {section.id === 'analytics' && <a href={analyticsPolicy} className="inline-flex min-h-11 items-center font-semibold text-[var(--accent-strong)] underline">{policy.analyticsLink}</a>}
                {section.contact && <a href={cafe.contactUrl} className="brew-button">{policy.whatsappLabel}</a>}
              </section>
            ))}
          </article>
        </div>
      </div>
    </main>
  );
}
