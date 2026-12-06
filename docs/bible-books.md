# UBG books (D12, D102)

The 66 rows of `bible_books` (source: `src/lib/bible/books.js`), taken
from UBG's own USFM headers on eBible.org: `\toc1` (name) and `\toc3`
(abbreviation). Articles show the abbreviation, e.g. „…” (J 3,16 UBG).
Please check them; corrections go into `books.js` and reach the database
at the next worker start (or `npm run bible:load`).

Notes: UBG writes numbered books without a space (1Kor, 1Sm, 1J); book 2
is "Wyjścia" in `\toc1` (its `\h` says "Księga Wyjścia"); one-chapter
books show the chapter too (Jud 1,25).

| # | OSIS | Name | Abbreviation | eBible code |
| --- | --- | --- | --- | --- |
| 1 | Gen | Księga Rodzaju | Rdz | GEN |
| 2 | Exod | Wyjścia | Wj | EXO |
| 3 | Lev | Księga Kapłańska | Kpł | LEV |
| 4 | Num | Księga Liczb | Lb | NUM |
| 5 | Deut | Księga Powtórzonego Prawa | Pwt | DEU |
| 6 | Josh | Księga Jozuego | Joz | JOS |
| 7 | Judg | Księga Sędziów | Sdz | JDG |
| 8 | Ruth | Księga Rut | Rt | RUT |
| 9 | 1Sam | I Księga Samuela | 1Sm | 1SA |
| 10 | 2Sam | II Księga Samuela | 2Sm | 2SA |
| 11 | 1Kgs | I Księga Królewska | 1Krl | 1KI |
| 12 | 2Kgs | II Księga Królewska | 2Krl | 2KI |
| 13 | 1Chr | I Księga Kronik | 1Krn | 1CH |
| 14 | 2Chr | II Księga Kronik | 2Krn | 2CH |
| 15 | Ezra | Księga Ezdrasza | Ezd | EZR |
| 16 | Neh | Księga Nehemiasza | Neh | NEH |
| 17 | Esth | Księga Estery | Est | EST |
| 18 | Job | Księga Hioba | Hi | JOB |
| 19 | Ps | Księga Psalmów | Ps | PSA |
| 20 | Prov | Księga Przysłów | Prz | PRO |
| 21 | Eccl | Księga Kaznodziei | Kaz | ECC |
| 22 | Song | Pieśń nad Pieśniami | Pnp | SOL |
| 23 | Isa | Księga Izajasza | Iz | ISA |
| 24 | Jer | Księga Jeremiasza | Jr | JER |
| 25 | Lam | Lamentacje | Lm | LAM |
| 26 | Ezek | Księga Ezechiela | Ez | EZE |
| 27 | Dan | Księga Daniela | Dn | DAN |
| 28 | Hos | Księga Ozeasza | Oz | HOS |
| 29 | Joel | Księga Joela | Jl | JOE |
| 30 | Amos | Księga Amosa | Am | AMO |
| 31 | Obad | Księga Abdiasza | Ab | OBA |
| 32 | Jonah | Księga Jonasza | Jon | JON |
| 33 | Mic | Księga Micheasza | Mic | MIC |
| 34 | Nah | Księga Nahuma | Na | NAH |
| 35 | Hab | Księga Habakuka | Ha | HAB |
| 36 | Zeph | Księga Sofoniasza | So | ZEP |
| 37 | Hag | Księga Aggeusza | Ag | HAG |
| 38 | Zech | Księga Zachariasza | Za | ZEC |
| 39 | Mal | Księga Malachiasza | Ml | MAL |
| 40 | Matt | Ewangelia Mateusza | Mt | MAT |
| 41 | Mark | Ewangelia Marka | Mk | MAR |
| 42 | Luke | Ewangelia Łukasza | Łk | LUK |
| 43 | John | Ewangelia Jana | J | JOH |
| 44 | Acts | Dzieje Apostolskie | Dz | ACT |
| 45 | Rom | List do Rzymian | Rz | ROM |
| 46 | 1Cor | I List do Koryntian | 1Kor | 1CO |
| 47 | 2Cor | II List do Koryntian | 2Kor | 2CO |
| 48 | Gal | List do Galacjan | Ga | GAL |
| 49 | Eph | List do Efezjan | Ef | EPH |
| 50 | Phil | List do Filipian | Flp | PHI |
| 51 | Col | List do Kolosan | Kol | COL |
| 52 | 1Thess | I List do Tesaloniczan | 1Tes | 1TH |
| 53 | 2Thess | II List do Tesaloniczan | 2Tes | 2TH |
| 54 | 1Tim | I List do Tymoteusza | 1Tm | 1TI |
| 55 | 2Tim | II List do Tymoteusza | 2Tm | 2TI |
| 56 | Titus | List do Tytusa | Tt | TIT |
| 57 | Phlm | List do Filemona | Flm | PHM |
| 58 | Heb | List do Hebrajczyków | Hbr | HEB |
| 59 | Jas | List Jakuba | Jk | JAM |
| 60 | 1Pet | I List Piotra | 1P | 1PE |
| 61 | 2Pet | II List Piotra | 2P | 2PE |
| 62 | 1John | I List Jana | 1J | 1JO |
| 63 | 2John | II List Jana | 2J | 2JO |
| 64 | 3John | III List Jana | 3J | 3JO |
| 65 | Jude | List Judy | Jud | JUD |
| 66 | Rev | Objawienie Jana | Obj | REV |
