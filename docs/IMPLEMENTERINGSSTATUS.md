# Implementeringsstatus

Opdateret 16. november 2026. Arbejdet er holdt inden for punkt 1–3 i [udviklingsplanen](UDVIKLINGSPLAN.md). Se [den første valideringsrapport](VALIDERING_2026-11-15.md) og [opfølgningen om oprettelse og aktive backendnedbrud](VALIDERING_2026-11-16.md) for metode, native resultater og begrænsninger.

## Hvor vi står

| Punkt | Leveret | Resterende begrænsning |
| --- | --- | --- |
| 1. Afgræns stop og fortsæt køen | Tasklokale fejl, watchdog, bekræftet interrupt/inbox-afstemning, afgrænset ventetid og synlig blokering ved uafklaret aktivitet. Native developer- og supervisorstop er afprøvet med B/C bagefter. | Ingen rigtig 16-timers- eller weekendkørsel. Statuskontrol er ikke en atomisk serverlås. |
| 2. Supervisorhandlinger | UPDATE_PLAN, PARK_TASK, RESUME_TASK, VERIFY, fremdriftsstatus og native tool-evidens. Taskversion, scopefelter, budgetter og rækkefølge beskyttes. Native deny-all er afprøvet med positiv kontrol. | VERIFY delegerer til developer; uafhængig udførelse og filrevision hører fortsat til punkt 8. OS-isolation er ikke implementeret. |
| 3. Holdbar genoptagelse | Journalførte native ID'er, developer-/reviewfaser, gemte resultater, deduplikerede supervisorhandlinger, interaktionsjournaler, proceslåse efter nedbrud, beskyttede samtidige configopdateringer og genoptagelig mappe-/sessionsoprettelse. Aktivt OpenCode-nedbrud er liveafprøvet; delvist output kræver fortsættelse og kan ikke tælle som færdigt svar. | Ingen automatisk genstartstjeneste. Maskingenstart og diskfejl er ikke livevalideret. Filerne er ikke én samlet transaktion. |

Alle **186 automatiske tests består**, herunder de tidligere 12 processtopscenarier og seks nye stopgrænser under oprettelse. Den automatiske suite bruger ingen rigtig model. Separate liveforsøg er gennemført med installeret OpenCode v2.2.5 og `openai/gpt-6-luna` i `~/nightshift-test/validation-20261115` og `validation-20261116`, også med SIGKILL af Nightshift, OpenCode-genstart med ventende inbox-input og nedbrud under aktiv generation.

De to konkret udpegede afslutningspunkter er håndteret: afbrudt oprettelse genbruger samme identitet, og aktive backendnedbrud fører til kontrolleret fortsættelse eller synlig standsning og senere køfortsættelse. Næste skridt er repræsentativ praktisk brug. Det er fortsat en preview; tabellen er ikke en påstand om alle tænkelige nedbrudsscenarier eller langtidsegenskaber.

## Seneste afgrænsede commits

| Commit | Ændring |
| --- | --- |
| `ef7d8b9` | Native sessions-ID reserveres før oprettelse; også supervisoroprettelse kan genoptages efter mistet kvittering. |
| `2c91b1b` | Stagingmappe og inode journalføres før offentliggørelse; genoptagelse overskriver ikke navnekollisioner. |
| `60d4943` | Native succesudfald kræves før review; uafsluttet generation får kun afgrænset, journalført fortsættelse. |
| `c69201e` | Linux-proceslås med ejeridentitet og kontrolleret genvinding efter processtop. |
| `d784ec6` | Native sessions oprettes med eksplicit location.directory. |
| `2bdcabb` | Journalførte prompts med stabile native ID'er og synkroniseret statelagring. |
| `1f8113b` | Genoptagelse af developer-/reviewfaser og allerede udførte supervisorhandlinger efter processtop. |
| `84f51da` | Native tool-input, output og exitkode bevares i supervisorens historikudtræk. |
| `f8c6125` | Afstemning af afbrudte spørgsmål, formsvar og permission-grants efter processtop. |
| `6b775b9` | Samtidige configopdateringer bevarer hinandens ændringer; konflikter på samme felt afvises. |
| `d6431c8` | Native sessions i forkert projektmappe afvises uden automatisk erstatning. |
| `821acbf` | VERIFY gennem almindelige developer-cyklusser inden for eksisterende grænser. |
| `938d623` | Udløbet run-deadline er et forventet budgetstop med tydelig årsag. |
| `5360f8b` | Supervisoren kræver eksklusiv deny-all; ekstra allow-regler accepteres ikke. |
| `2c13420` | En fejlet låseoverdragelse efterlader ikke en ejerpost for den levende kalder. |
| `88f5fb7` | Allerede-steered native inbox-input vækkes med samme optagelses-ID. |

Tidligere leverancer omfattede tasklokal forberedelse og fejlindkapsling (`0aff73b`, `cf9760b`), streamingdiagnose (`07c866c`), afstemning af fejlede generationer (`2984bee`), særskilt køventetid (`ba26521`), opstartsspørgsmål (`32f342a`), ansvaret for subagents (`6141823`) og de første supervisorhandlinger (`feff5bb`, `9a73b10`, `a73fcca`).

## Brug og afgrænsning

At starte den eksisterende kø igen genoptager gemte checkpoints med samme sessioner, forbrug og reviewtællere. **Genstart** på en task er fortsat en udtrykkelig nulstilling. Slet ikke state eller ejerfiler som en almindelig recoveryprocedure. En uafklaret native handling skal afstemmes først.

Kun observeret indsats tæller mod minimumstid. Et uobserveret tidsrum efter processtop logges særskilt, mens den oprindelige absolutte deadline bevares. En genstart giver ikke ekstra tid. `watchdog.maxTaskResumes` er som udgangspunkt 2 pr. task og nulstilles kun ved udtrykkelig taskgenstart.

OpenCode ejer sine subagents. Nightshift sekventerer developerens hovedforløb og supervisoren og kontrollerer faktisk foreground-status. Det tilføjer ikke child-agentorkestrering eller ressourcebudgettering.

Forberedelse af nye mapper og native sessions har nu gemte reservationer før de eksterne effekter. Efter et processtop kan samme native sessions-ID og samme publicerede mappe genkendes. En eksisterende fremmed mappe, en ændret reservation eller en ændret sessionstildeling bliver afvist. Projektfiler, config og state er fortsat ikke én samlet transaktion.

Hvis kun OpenCode går ned, mens Nightshift kører, kan runtime standse med en synlig blokering, fordi afstemning ikke er mulig. Efter server- og runtimestart kan køen fortsætte, mens opgaven med et journalført fejlet kald bevares til gennemgang. Der er ikke tilføjet automatisk tjenestegenstart; det er fortsat punkt 7.

Ændringerne er committed i kildekoden. Der er **ikke** bygget eller installeret en ny release. Næste praktiske skridt er repræsentative opgaver i korte forløb og derefter en overvåget nat, så modelkvalitet og menneskeligt efterarbejde kan vurderes.
