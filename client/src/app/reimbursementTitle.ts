import { h, type Child } from "signal-dom";
import { money } from "./ui";

type HanSegmenter = {
  segment(text: string): Iterable<{ segment: string }>;
};
type HanSegmenterConstructor = new (locale: string, options: { granularity: "word" }) => HanSegmenter;

const HAN = /\p{Script=Han}/u;
const HAN_SUFFIX = /^[场場费費车車站室的了票們们]$/u;
const CLOSING_PUNCTUATION = /^[，。、；：！？,.!?;:）)」』】》]+$/u;
const OPENING_PUNCTUATION = /^[（(「『【《]+$/u;

/** Add break opportunities between Chinese words without splitting individual compound words. */
function reimbursementReason(text: string, locale: string): Child {
  const Ctor = (Intl as typeof Intl & { Segmenter?: HanSegmenterConstructor }).Segmenter;
  if (!HAN.test(text) || !Ctor) return text;
  const segments = Array.from(new Ctor(locale === "zh-HK" ? "zh-HK" : "zh-CN", { granularity: "word" }).segment(text), (x) => x.segment);
  const chunks: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    let part = segments[i];
    const previous = chunks[chunks.length - 1];
    if (previous !== undefined) {
      if (
        CLOSING_PUNCTUATION.test(part) ||
        OPENING_PUNCTUATION.test(previous) ||
        (HAN.test(previous) && HAN_SUFFIX.test(part)) ||
        (/^[到去在和与與从從往至]$/u.test(previous) && HAN.test(part))
      ) {
        chunks[chunks.length - 1] += part;
        continue;
      }
    }
    // Transliterated names are often split into single characters.
    if (Array.from(part).length === 1 && HAN.test(part) && !/^[到去在和与與从從往至]$/u.test(part)) {
      while (segments[i + 1] && HAN.test(segments[i + 1])) {
        const next = segments[++i];
        part += next;
        if (Array.from(next).length > 1) break;
      }
    }
    chunks.push(part);
  }
  const result: Child[] = [];
  chunks.forEach((chunk, i) => {
    const previous = chunks[i - 1];
    if (
      previous !== undefined &&
      (HAN.test(Array.from(previous).at(-1) ?? "") || HAN.test(Array.from(chunk)[0] ?? "")) &&
      !/\s$/.test(previous) &&
      !/^\s/.test(chunk)
    ) {
      result.push(h("wbr"));
    }
    result.push(chunk);
  });
  return result;
}

export function reimbursementTitleContent(reason: string, amountMinor: number, currency: Parameters<typeof money>[1], locale: string, clamp = false): Child[] {
  return [
    h("span", { class: clamp ? "reimb-detail-reason reimb-change-reason-clamp" : "reimb-detail-reason" }, reimbursementReason(reason, locale)),
    h("span", { dir: "ltr", class: "ltr-iso reimb-detail-amount" }, money(amountMinor, currency)),
  ];
}
