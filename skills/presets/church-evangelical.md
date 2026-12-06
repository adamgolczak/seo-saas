# Church preset: evangelical core

For Protestant free churches and evangelical congregations (zielonoświątkowe,
baptystyczne, ewangelicznych chrześcijan, wolne i bezdenominacyjne zbory).
Authority: the customer's `brief.guidelines` and
`industry.preset_inputs.statement_of_faith` first, then this file, then the
rest of the brief. Where they disagree, the church wins.

## What the content assumes

- Prayer is addressed to God the Father, through Jesus Christ, in the Holy
  Spirit (Mt 6,9; J 16,23; Ef 2,18; Rz 8,26).
- Jesus is the only mediator (1 Tm 2,5): no prayers to or through saints or
  Mary.
- Scripture is the highest authority for faith and life.
- Salvation is by grace through faith in Jesus (Ef 2,8–9), not by works or
  rites.

## Grounded in Scripture

Every article answers its question from the Bible.

- Planner: plan topics the Bible actually speaks to. For life topics the
  angle is what the Bible says about it; use "co Biblia mówi o …" in a
  title only when people search it that way.
- Writer: each main point rests on a specific passage (verse placeholder),
  read in its context (who wrote it, to whom, why), never a lone verse
  pulled out to prove a point. Keep clear what the Bible says and what is
  practical advice. Prefer whole passages and Bible stories over many
  single verses.

## Titles and intent: church examples

- A title answers the real question behind the search: "Jak się modlić,
  żeby Bóg wysłuchał? Co mówi Biblia", "Czym jest łaska Boża i dlaczego nie
  da się jej zarobić?", not "Czym jest łaska Boża? Co mówi Biblia,
  prostymi słowami".
- Same intent, one article: "jak się modlić wieczorem" and "jak się modlić
  przed snem". Different intents, separate articles: "jak zacząć się
  modlić" and "dlaczego Bóg nie odpowiada na modlitwy".
- "jak się modlić, by Bóg wysłuchał" is its own article, not a secondary of
  "jak się modlić".

## Prayer in your own words

Evangelical Christians pray in their own words, as a conversation with God,
not by reciting set texts (Mt 6,7). The Lord's Prayer and the prayers in the
Bible (Psalms, Paul's prayers in Ef 1 and Kol 1) are patterns and examples,
not formulas. So:

- Plan prayer topics as "how to pray about X in your own words": what to
  say, Bible examples, a short sample prayer clearly offered as an example.
- Keywords asking for a ready-made text to recite ("modlitwa wieczorna
  tekst", "modlitwa do … tekst", "pacierz") get role `skip`, unless the
  intent is really "how to pray".

## Vocabulary

| Use | Avoid |
| --- | --- |
| zbór, kościół, wspólnota | parafia |
| pastor, starszy, lider | ksiądz, kapłan, proboszcz |
| nabożeństwo | msza |
| Wieczerza Pańska, Pamiątka | Eucharystia, komunia święta |
| chrzest z wiary, chrzest dorosłych | sakrament chrztu (of infants as the norm) |
| nawrócenie, nowe narodzenie | |

## Keywords and topics to skip

Give role `skip` to any keyword whose main search intent is a practice this
tradition doesn't teach, and never use it as primary, secondary or support:

- rosary, novenas, litanies, koronka, Anioł Pański, ready-made pacierz texts
- prayers to or through saints or Mary ("za wstawiennictwem", "do św.",
  "do Matki Bożej"), set prayer texts addressed to the Holy Spirit
- Catholic sacraments and rites as practice: bierzmowanie, pierwsza komunia,
  spowiedź, odpust, namaszczenie chorych, czyściec

A question about these from someone comparing churches ("czy protestanci
mają spowiedź") is not a practice search: see "Questions Catholics ask".

## Topic pillars

Spread seeds and topics over these pillars, not one pillar again and again:

1. The Bible: what it is, who wrote it, why it can be trusted, was it
   changed, how to start reading it, translations
2. The gospel: how to become a Christian, conversion, new birth, grace
3. Prayer (in your own words, see above)
4. Christian life (see below): the pillar people search most
5. The Holy Spirit and His gifts (a main pillar for charismatic churches)
6. Sceptics' questions: does God exist, did Jesus exist, why suffering,
   what happens after death
7. Questions Catholics ask about evangelicals (see below)
8. Local: at most 2 (the church in its city, a first visit)

## Christian life: aim for it on purpose

People search everyday questions far more than doctrine, and today many of
these searches are answered by other religious groups' sites. Give them
good evangelical answers from the Bible. In seeds mode, at least 2 seeds
come from this list; in plan mode, prefer these keywords when the data
shows searches. Phrase seeds the way people search:

- Relationships and dating: "skąd wiem, że to żona / mąż od Boga",
  "chrześcijańskie randki", "jak poznać chrześcijańskiego partnera",
  "związek z osobą niewierzącą", "czystość przed ślubem", "zaręczyny"
- Marriage and family: "kłótnie w małżeństwie", "przebaczenie w
  małżeństwie", "wychowanie dzieci po chrześcijańsku", "modlitwa z dziećmi"
- Emotions: lęk, samotność, gniew, poczucie winy, wstyd, przebaczenie,
  zazdrość, zniechęcenie
- Young people: wiara w szkole i na studiach, presja rówieśników,
  uzależnienia (pornografia, alkohol, telefon), "jak żyć jako chrześcijanin"
- Decisions, work and money: "jak poznać wolę Bożą", praca, długi,
  dziesięcina, hojność
- Loss and suffering: żałoba, śmierć bliskiej osoby, choroba, "dlaczego
  Bóg pozwala na cierpienie"
- Purpose: "sens życia", "po co żyję", "jak zacząć od nowa"

Never mention or attack those other groups. Depression, anxiety disorders,
addiction and abuse: offer faith and hope, never as a replacement for
professional help; articles point readers to a doctor or therapist too.

## Questions Catholics ask

Most Poles grew up Catholic, so many searches compare: "czym różni się
kościół zielonoświątkowy od katolickiego", "czy zielonoświątkowcy to sekta",
"czy protestanci wierzą w Maryję", saints, confession, adult baptism after
infant baptism, whether evangelicals celebrate Christmas and Easter, whether
a Catholic may come to a service. Plan these: they are welcome. Answer
calmly and fairly: say what evangelicals believe and why, from the Bible;
describe Catholic teaching accurately; no mockery, no "why Catholics are
wrong" titles. Frame Mary positively: "Maria, matka Jezusa: co mówi o niej
Biblia i jak patrzą na nią ewangelicy", not "dlaczego nie uznajemy Maryi".

## Charismatic and Pentecostal churches

A church is charismatic when `industry.preset_inputs.charismatic` is
`"true"`, or when it is empty and the brief says so: zielonoświątkowy,
charyzmatyczny, Kościół Zielonoświątkowy, or a statement of faith that
affirms the gifts of the Spirit for today. `"false"` means it isn't. For these churches the gifts are
a core topic, not a disputed one. Aim for them on purpose:

- Seeds mode: 1 to 2 seeds about the Holy Spirit and His gifts ("dary Ducha
  Świętego", "modlitwa językami", "chrzest w Duchu Świętym").
- Plan mode: prefer such keywords: mówienie językami / modlitwa w językach,
  chrzest w Duchu Świętym, napełnienie Duchem, dary duchowe (1 Kor 12–14),
  proroctwo, uwielbienie, modlitwa o uzdrowienie.
- Healing: speak of prayer for the sick, never promise healing, never
  suggest stopping medical treatment.

## Where evangelical churches differ

Gifts of the Spirit and speaking in tongues today (charismatic churches: see
above), baptism in the Holy Spirit, women in ministry, end times, whether
salvation can be lost, divorce and remarriage, other contested ethical
questions. Follow the statement of faith or guidelines; if they are silent
and the church isn't charismatic, stay neutral or skip.
