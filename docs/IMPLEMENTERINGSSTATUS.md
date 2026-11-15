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
| `6141823` | OpenCode ejer styringen af sine subagents. Nightshift sekventerer developerens hovedforløb og supervisoren. |
| `feff5bb` | Supervisoren kan gemme en intern arbejdsplan med taskversion. Forældede reviews kasseres ved taskændringer; uvedkommende handlingsfelter afvises. |
| `9a73b10` | Supervisoren kan parkere sin aktuelle task med begrundelse og bevare forbruget, mens køen fortsætter. |
| `a73fcca` | Under et andet review kan supervisoren anmode om genoptagelse af en parkeret task inden for dens resterende budget og eksisterende køprioritet. |

Opgaveindhold og brugerens rækkefølge bevares. `UPDATE_PLAN`, `PARK_TASK` og `RESUME_TASK` udføres gennem et valideret runtimeinterface; de giver ingen native skriveværktøjer til supervisoren. Handlinger og afvisninger logges med taskversion, session og begrundelse. `VERIFY` og afhængighedsstyring er ikke implementeret endnu.

Genoptagelse ændrer ikke native session, projektinstruktionsbaseline, brugt tid eller reviewtæller. Kun tasks parkeret gennem supervisorhandlingen kan genoptages på denne måde. `watchdog.maxTaskResumes` er som udgangspunkt 2 pr. task og kan sættes til 0 for at deaktivere handlingen. Grænsen bevares på tværs af kørsler. Brugerens eksplicitte Genstart nulstiller fortsat forbruget og rydder også den interne plan, parkering og genoptagelsestæller. Der er ikke indført et selvstændigt sweep, der genvurderer parkerede tasks, når der ikke er flere reviews i køen.

## Verifikation og begrænsninger

Alle 135 automatiske tests består. Forløbstests bruger den rigtige Nightshift-runtime med en simuleret OpenCode-klient og kontrolleret tid. De dækker blandt andet A-fejl efterfulgt af B/C, supervisor-stall, mistede prompt-/interruptkvitteringer, uafklaret aktivitet og streaming over 16 og 64 simulerede timer. De nye handlinger er testet med gemt intern plan, taskændring under review, afvisning af skjulte taskændringer, parkering og genoptagelse med bevaret forbrug samt både højere og lavere prioritet i køen. Det dokumenterer runtimeadfærd i de beskrevne scenarier; det dokumenterer ikke modellernes faglige kvalitet eller virkelig nat-/weekenddrift. De nye supervisorhandlinger er endnu ikke modelvalideret live.

Installeret OpenCode v2.2.5 blev afprøvet med en separat lokal server og en disponibel, inaktiv native session. Interrupt med `resume=false` blev accepteret og rapporterede `interrupted: false`; aktivitetslisten var tom. Der blev ikke sendt modelprompts. Afbrydelse af en virkelig aktiv model og langtidsdrift kræver stadig native validering.

Aktivitetsroutens kontrakt beskriver kun foreground Session drains. Kontrollen dokumenterer derfor ikke fravær af genererende baggrunds-subagents. Der er heller ikke dokumenteret serveromfattende låsning eller OS-isolation af supervisoren.

Ejerskab af afsendte prompts spores i den aktuelle proces. En holdbar handlingjournal, automatisk genoptagelse efter processtop og crash-sikker afstemning er fortsat udestående. Ændringerne er committed i kildekoden; ingen release eller installation er foretaget.

## Afklaret ansvar for subagents

Brugeren har afklaret, at OpenCode selv må styre sine subagents; dette skal supervisoren ikke håndtere. Nightshift sekventerer developerens hovedforløb og supervisoren efter native foreground-status og bevarer kontrollen over andet eksternt forgrundsarbejde. Der indføres ikke særskilt styring, afbrydelse eller kapacitetskontrol af child agents.

Dette erstatter det tidligere krav om kun én generation inklusive alle child sessions. Det er en ansvarsafgrænsning, ikke dokumentation for at baggrunds-subagents er inaktive. Produktet bindes fortsat ikke til bestemt hardware eller provider.

Næste større arbejde er holdbar afstemning efter processtop og det resterende supervisorinterface. Prioritet 1 afsluttes først efter den resterende native validering af hovedforløb, tool-/kompakteringsaktivitet og supervisorens faktiske værktøjsbegrænsning.
