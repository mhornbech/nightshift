# Implementeringsstatus

15. november 2026. Første del af [udviklingsplanen](UDVIKLINGSPLAN.md), med fokus på at en taskfejl ikke koster resten af køen.

## Leverede ændringer

| Commit | Afgrænset ændring |
| --- | --- |
| `0aff73b` | Fejl ved developer-forberedelse tilskrives tasken; næste task får mulighed for at køre. |
| `cf9760b` | Dashboardet udskyder oprettelse af developer-folder og session til taskens faktiske dispatch. |
| `07c866c` | Watchdog genkender fremdrift i eksisterende tekst-, reasoning- og tool-dele i aktuelle svar. |
| `2984bee` | Runtime afstemmer egne fejlede eller udløbne generationer før næste task, også ved mistet kvittering. Uafklaret aktivitet giver en synlig blokering af hele køen. |
| `ba26521` | Ventetid på anden aktivitet begrænses og registreres særskilt fra taskindsats. Eksternt arbejde afbrydes ikke. |
| `32f342a` | Fejl og supervisor-stall ved allerede ventende spørgsmål isoleres til den berørte task, når runtime kan afklare aktiviteten. |

Opgaveindhold og brugerens rækkefølge bevares. Der er ikke tilføjet supervisorværktøjer til parkering/genoptagelse eller afhængighedsstyring endnu.

## Verifikation og begrænsninger

Alle 126 automatiske tests består. Forløbstests bruger den rigtige Nightshift-runtime med en simuleret OpenCode-klient og kontrolleret tid. De dækker blandt andet A-fejl efterfulgt af B/C, supervisor-stall, mistede prompt-/interruptkvitteringer, uafklaret aktivitet og streaming over 16 og 64 simulerede timer. Det dokumenterer runtimeadfærd i de beskrevne scenarier; det dokumenterer ikke modellernes faglige kvalitet eller virkelig nat-/weekenddrift.

Installeret OpenCode v2.2.5 blev afprøvet med en separat lokal server og en disponibel, inaktiv native session. Interrupt med `resume=false` blev accepteret og rapporterede `interrupted: false`; aktivitetslisten var tom. Der blev ikke sendt modelprompts. Afbrydelse af en virkelig aktiv model og langtidsdrift kræver stadig native validering.

Aktivitetsroutens kontrakt beskriver kun foreground Session drains. Kontrollen dokumenterer derfor ikke fravær af genererende baggrunds-subagents. Der er heller ikke dokumenteret serveromfattende låsning eller OS-isolation af supervisoren.

Ejerskab af afsendte prompts spores i den aktuelle proces. En holdbar handlingjournal, automatisk genoptagelse efter processtop og crash-sikker afstemning er fortsat udestående. Ændringerne er committed i kildekoden; ingen release eller installation er foretaget.

## Afklaring før videre generationsstyring

Den nuværende regel kræver højst én genererende OpenCode-session, inklusive supervisor og developer. Brugerens begrundelse er begrænset modelkapacitet. Reglen er ikke lempet i denne leverance.

Der skal vælges mellem at bevare dette krav for alle child sessions og finde en dokumenterbar håndhævelse, eller at tillade OpenCodes egne subagents og lade Nightshift sekventere developerens hovedforløb og supervisoren. Sidstnævnte kræver fortsat afklaring af, hvornår child-arbejde er afsluttet; en idle forældresession er ikke i sig selv dokumentation. Ingen af valgene skal binde produktet til bestemt hardware eller provider.

Derefter fortsætter planen med afgrænsede supervisorhandlinger og holdbar genoptagelse. Prioritet 1 afsluttes først efter den resterende native validering, herunder child-/tool-/kompakteringsaktivitet og supervisorens faktiske værktøjsbegrænsning.
