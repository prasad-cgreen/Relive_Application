"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Check, CircleCheck, FileSearch, Lock, Phone, ShieldCheck, Users } from "lucide-react";
import { Trans, useTranslation } from "react-i18next";
import { SUPPORT_EMAIL, SUPPORT_PHONE, SUPPORT_TEL } from "../lib/contact";
import { LiveCards, LiveStrip, type LiveSummary } from "./resolution-impact";

// The landing page's sections (styles: app/landing.css). Text: locales/<language>/landing.ts.

// `value` is the list the backend accepts (CONCERN_OPTIONS in @relive/shared), sent as is in either language; the answers
// personalise the dashboard summary. `label` is only what the chip shows.
const CONCERNS = [
  { value: "I am struggling with overdue payments", label: "concerns.overdue" },
  { value: "I want to explore closing my debts", label: "concerns.closing" },
  { value: "My monthly repayments are too high", label: "concerns.high" },
  { value: "Something in my report looks wrong", label: "concerns.wrong" },
  { value: "I need help speaking to my lenders", label: "concerns.lenders" },
  { value: "I am not sure where to start", label: "concerns.unsure" },
] as const;
// Picking a concern brings its closest story to the front and keeps it there (auto-rotation stops).
const STORY_FOR_CONCERN = [0, 4, 1, 3, 2, 5];

// Each story's words: slides.<id>.tag / title / accent / body / note.
const SLIDES = [
  { src: "/hero/story1.webp", id: "story1" },
  { src: "/hero/story2.webp", id: "story2" },
  { src: "/hero/story3.webp", id: "story3" },
  { src: "/hero/story4.webp", id: "story4" },
  { src: "/hero/story5.webp", id: "story5" },
  { src: "/hero/story6.webp", id: "story6" },
] as const;

const TRUST = ["trust.noImpact", "trust.threeMinutes", "trust.realPeople"] as const;

const Tick = ({ size = 14 }: { size?: number }) => <Check className="ico" size={size} strokeWidth={3} aria-hidden="true" />;

type HeroProps = {
  concern: string;
  onConcern: (concern: string) => void;
  details: string;
  onDetails: (details: string) => void;
  onStart: () => void;
  summary: LiveSummary;
};

/**
 * Dark hero: each story's words on the left over the "What brings you to Relive" chips, its photo at the front of the
 * deck on the right, the live strip along the bottom. The deck moves on when the current dot fills (5 s, CSS), pauses
 * while hovered, and stops once a concern is picked; reduced motion stops it too (no animation, so no animationend).
 */
export function LandingHero({ concern, onConcern, details, onDetails, onStart, summary }: HeroProps) {
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const { t } = useTranslation("landing");
  const current = SLIDES[slide].id;

  return (
    <section className="hero">
      <div className="hbg" aria-hidden="true" />
      <div className="glow g1" aria-hidden="true" />
      <div className="glow g2" aria-hidden="true" />
      <h1 className="vh">{t("tagline")}</h1>

      <div className="wrap heroGrid">
        <div className="hl">
          <p className="htag">
            <span className="edot" aria-hidden="true" />
            <span key={slide} className="sx">
              {t(`slides.${current}.tag`)}
            </span>
          </p>
          {/* Keyed by slide, so each change replays the words' entrance. */}
          <div className="hstack">
            <p key={`t${slide}`} className="ttl dsp sw">
              {t(`slides.${current}.title`)}{" "}
              <span className="acc">
                <span className="un">{t(`slides.${current}.accent`)}</span>
              </span>
            </p>
            <p key={`b${slide}`} className="sbody sw dl1">
              {t(`slides.${current}.body`)}
            </p>
            <p key={`n${slide}`} className="snote sw dl2">
              <ShieldCheck className="ico" size={18} aria-hidden="true" />
              {t(`slides.${current}.note`)}
            </p>
          </div>

          <div className="qrow">
            <p className="qlab" id="concern-question">
              {t("hero.question")}
            </p>
            <span className="stepB">{t("hero.step")}</span>
          </div>
          <div className="chips" id="start" role="group" aria-labelledby="concern-question">
            {CONCERNS.map((option, i) => (
              <button
                key={option.value}
                type="button"
                className={option.value === concern ? "chip on" : "chip"}
                aria-pressed={option.value === concern}
                onClick={() => {
                  onConcern(option.value);
                  setSlide(STORY_FOR_CONCERN[i]);
                }}
              >
                <Check className="ico" aria-hidden="true" />
                {t(option.label)}
              </button>
            ))}
          </div>
          <div className="scif">
            {concern && (
              <div className="more">
                <label htmlFor="concern-details" className="talab">
                  <Trans t={t} i18nKey="hero.detailsLabel" components={{ opt: <span /> }} />
                </label>
                <textarea
                  id="concern-details"
                  className="ta"
                  rows={2}
                  maxLength={800}
                  value={details}
                  onChange={(e) => onDetails(e.target.value)}
                  placeholder={t("hero.detailsPlaceholder")}
                />
              </div>
            )}
          </div>
          <div className="ctaRow">
            <button type="button" className="btn btnE btnGo" onClick={onStart}>
              {t("hero.start")}
              <span className="arc">
                <ArrowRight className="ico" size={18} aria-hidden="true" />
              </span>
            </button>
            <ul className="trust">
              {TRUST.map((item) => (
                <li key={item}>
                  <Tick />
                  {t(item)}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div
          className={`stage${paused ? " paused" : ""}${concern ? " locked" : ""}`}
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          <span className="halo" aria-hidden="true" />
          <span className="halo halo2" aria-hidden="true" />
          {SLIDES.map((story, i) => {
            const position = (i - slide + SLIDES.length) % SLIDES.length; // 0 front, 1 right, 5 left, 2-4 hidden
            return (
              <button
                key={story.src}
                type="button"
                className={`dk p${position}`}
                aria-label={t("hero.showStory", { tag: t(`slides.${story.id}.tag`) })}
                tabIndex={position >= 2 && position <= 4 ? -1 : undefined}
                onClick={() => setSlide(i)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- static files in public/, nothing for next/image to optimise */}
                <img src={story.src} alt="" width={244} height={286} draggable={false} />
                <span className="dcap">{t(`slides.${story.id}.tag`)}</span>
              </button>
            );
          })}

          <LiveCards summary={summary} />

          <div className="dots">
            {SLIDES.map((story, i) => (
              <button
                key={story.src}
                type="button"
                className="dotB"
                aria-label={t("hero.storyDot", { n: i + 1, total: SLIDES.length, tag: t(`slides.${story.id}.tag`) })}
                aria-current={i === slide || undefined}
                onClick={() => setSlide(i)}
              >
                <span className={i === slide ? "dot on" : "dot"}>
                  <span className="dfill" onAnimationEnd={i === slide ? () => setSlide((i + 1) % SLIDES.length) : undefined} />
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <LiveStrip summary={summary} />
    </section>
  );
}

/** Step 2's picture: the same four accounts as on a credit report, then re-ordered by what needs attention first. */
function SortDemo() {
  const [sorted, setSorted] = useState(false);
  const [auto, setAuto] = useState(true); // flips by itself until a button is used
  const { t } = useTranslation("landing");
  useEffect(() => {
    if (!auto || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setSorted((value) => !value), 3600);
    return () => clearInterval(timer);
  }, [auto]);
  const choose = (value: boolean) => {
    setAuto(false);
    setSorted(value);
  };
  return (
    <div className="jill">
      <div className="seg" role="group" aria-label={t("sortDemo.label")}>
        <button type="button" className={sorted ? "sg" : "sg on"} aria-pressed={!sorted} onClick={() => choose(false)}>
          {t("sortDemo.asOnReport")}
        </button>
        <button type="button" className={sorted ? "sg on" : "sg"} aria-pressed={sorted} onClick={() => choose(true)}>
          {t("sortDemo.withRelive")}
        </button>
      </div>
      <div className={sorted ? "rows sorted" : "rows"}>
        <div className="row rA">
          <span>{t("sortDemo.personalLoan")}</span>
          <span className="tag gr">{t("sortDemo.onTrack")}</span>
        </div>
        <div className="row rB">
          <span>{t("sortDemo.creditCard")}</span>
          <span className="tag am">{t("sortDemo.attentionFirst")}</span>
        </div>
        <div className="row rC">
          <span>{t("sortDemo.groupLoan")}</span>
          <span className="tag gr">{t("sortDemo.onTrack")}</span>
        </div>
        <div className="row rD">
          <span>{t("sortDemo.twoWheelerLoan")}</span>
          <span className="tag am">{t("sortDemo.attention")}</span>
        </div>
      </div>
    </div>
  );
}

export function HowItWorks() {
  const { t } = useTranslation("landing");
  return (
    <section id="how-it-works" className="how">
      <div className="wrap">
        <div className="hhead reveal">
          <div>
            <p className="eyebrow">
              <span className="edot" aria-hidden="true" />
              {t("how.eyebrow")}
            </p>
            <h2 className="h2 dsp">{t("how.title")}</h2>
          </div>
          <div>
            <p className="lead" style={{ margin: 0 }}>
              {t("how.lead")}
            </p>
            <ul className="nos">
              {(["how.nos.passwords", "how.nos.agentCalls", "how.nos.signUps"] as const).map((item) => (
                <li key={item}>
                  <Tick />
                  {t(item)}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="jr">
          <div className="jline" aria-hidden="true">
            <span className="jdot" />
          </div>
          <ol className="jgrid">
            <li className="jc reveal">
              <span className="jn dsp">1</span>
              <div className="jcard">
                <div className="jill" aria-hidden="true">
                  <p className="illT">{t("hero.question")}</p>
                  <p className="mchip">
                    <Tick />
                    {t("concerns.high")}
                  </p>
                  <p className="mchip m2">
                    <Tick />
                    {t("concerns.closing")}
                  </p>
                  <p className="mchip m3">
                    <Tick />
                    {t("concerns.unsure")}
                  </p>
                  <div className="vline">
                    <span className="vp">
                      <Tick size={13} />
                      {t("how.mobileVerified")}
                    </span>
                    <span className="vp">
                      <Tick size={13} />
                      {t("how.panVerified")}
                    </span>
                  </div>
                </div>
                <h3 className="jt dsp">{t("how.step1Title")}</h3>
                <p className="jp">{t("how.step1Text")}</p>
              </div>
            </li>

            <li className="jc reveal">
              <span className="jn dsp">2</span>
              <div className="jcard">
                <SortDemo />
                <h3 className="jt dsp">{t("how.step2Title")}</h3>
                <p className="jp">{t("how.step2Text")}</p>
              </div>
            </li>

            <li className="jc reveal">
              <span className="jn dsp">3</span>
              <div className="jcard">
                <div className="jill ctr" aria-hidden="true">
                  <div className="callW">
                    <span className="pr" />
                    <span className="pr p2" />
                    <span className="pr p3" />
                    <span className="phone">
                      <Phone className="ico" size={24} />
                    </span>
                  </div>
                  <div className="vrow">
                    <span>{t("how.callAbout")}</span>
                    <span className="ok">
                      <Tick />
                      {t("how.requested")}
                    </span>
                  </div>
                  <p className="illF">
                    <Users className="ico" size={16} />
                    {t("trust.realPeople")}
                  </p>
                </div>
                <h3 className="jt dsp">{t("how.step3Title")}</h3>
                <p className="jp">{t("how.step3Text")}</p>
              </div>
            </li>
          </ol>
        </div>
      </div>
    </section>
  );
}

// Each point's words: security.points.<id>.title / text.
const PRIVACY_POINTS = [
  { icon: Lock, id: "encrypted" },
  { icon: ShieldCheck, id: "consent" },
  { icon: CircleCheck, id: "neverSold" },
  { icon: FileSearch, id: "audit" },
] as const;

export function Security() {
  const { t } = useTranslation("landing");
  return (
    <section id="security" className="sec">
      <div className="glow g3" aria-hidden="true" />
      <div className="wrap secGrid">
        <div className="reveal">
          <p className="eyebrow lt">
            <span className="edot" aria-hidden="true" />
            {t("security.eyebrow")}
          </p>
          <h2 className="h2 lt dsp">{t("security.title")}</h2>
          <p className="lead lt" style={{ maxWidth: 460 }}>
            {t("security.lead")}
          </p>
          <div className="lockW" aria-hidden="true">
            <span className="lring" />
            <span className="lcore">
              <Lock className="ico" size={30} />
            </span>
          </div>
        </div>
        <ul className="gcards">
          {PRIVACY_POINTS.map(({ icon: Icon, id }) => (
            <li key={id} className="reveal">
              <div className="gcard">
                <span className="gtile">
                  <Icon className="ico" size={22} aria-hidden="true" />
                </span>
                <h3 className="gh dsp">{t(`security.points.${id}.title`)}</h3>
                <p className="gp">{t(`security.points.${id}.text`)}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function FinalCta() {
  const { t } = useTranslation("landing");
  return (
    <section className="fin">
      <span className="orb o1" aria-hidden="true" />
      {/* The Relive mark, faint, with its centre dot pulsing */}
      <svg className="mark" viewBox="0 0 77 84" aria-hidden="true">
        <g fill="#12301f" opacity="0.1">
          <rect x="16" y="6" width="46" height="5" />
          <rect x="14" y="73" width="50" height="5" />
          <rect x="10.1113" y="16.0111" width="52.5928" height="5" transform="rotate(90.1275 10.1113 16.0111)" />
          <rect x="72.1171" y="16.0111" width="52.5928" height="5" transform="rotate(90.1275 72.1171 16.0111)" />
          <rect x="66.9066" y="14.3541" width="79.3051" height="5" transform="rotate(132.129 66.9066 14.3541)" />
          <rect x="63.8987" y="73.4351" width="33.9481" height="5" transform="rotate(-132.417 63.8987 73.4351)" />
          <ellipse cx="69" cy="75.5" rx="8" ry="8.5" />
          <ellipse cx="69" cy="8.5" rx="8" ry="8.5" />
          <ellipse cx="8" cy="8.5" rx="8" ry="8.5" />
          <ellipse cx="8" cy="75.5" rx="8" ry="8.5" />
        </g>
        <ellipse className="mdot" cx="38.5" cy="42" rx="11.5" ry="12" fill="#e0a22b" opacity="0.75" />
      </svg>
      <div className="wrap reveal">
        <p className="eyebrow finE">{t("final.eyebrow")}</p>
        <p className="finT dsp">
          <Trans t={t} i18nKey="final.text" components={{ strong: <strong /> }} />
        </p>
        <div className="finRow">
          <a className="btn btnD" href="#start">
            {t("final.cta")}
            <ArrowRight className="ico arw" size={18} aria-hidden="true" />
          </a>
          <ul className="trustD">
            {TRUST.slice(0, 2).map((item) => (
              <li key={item}>
                <Tick size={15} />
                {t(item)}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function LandingFooter() {
  const { t } = useTranslation("landing");
  return (
    <footer className="foot">
      <div className="wrap footIn">
        <div className="frow">
          <div style={{ maxWidth: 380 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- static SVG, nothing for next/image to optimise */}
            <img src="/relive-logo.svg" alt="Relive" width={105} height={30} className="flogo" />
            <p className="ftxt">{t("tagline")}</p>
            <p className="fcon">
              <a className="fcl" href={`mailto:${SUPPORT_EMAIL}`}>
                {SUPPORT_EMAIL}
              </a>
              <a className="fcl" href={`tel:${SUPPORT_TEL}`}>
                {SUPPORT_PHONE}
              </a>
            </p>
          </div>
          <nav className="fnav" aria-label={t("footer.navLabel")}>
            <a className="fl0" href="#how-it-works">
              {t("footer.howItWorks")}
            </a>
            <a className="fl0" href="#security">
              {t("footer.security")}
            </a>
            <a className="fl0" href="/privacy-policy" target="_blank" rel="noopener noreferrer">
              {t("footer.privacy")}
            </a>
            <a className="fl0" href="/terms-conditions" target="_blank" rel="noopener noreferrer">
              {t("footer.terms")}
            </a>
          </nav>
        </div>
        <div className="fbot">
          <p>{t("footer.copyright")}</p>
          <p>{t("footer.disclaimer")}</p>
        </div>
      </div>
    </footer>
  );
}
