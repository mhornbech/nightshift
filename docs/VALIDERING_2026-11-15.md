# Validering af Nightshift punkt 1–3

Dato: 15. november 2026. Testområde: `/home/kali/nightshift-test/validation-20261115`. Brugeren gav fri adgang til testområdet og godkendte fortsat arbejde inden for punkt 1–3.

## Miljø og metode

- Installeret OpenCode v2.2.5, separat lokal server på `127.0.0.1:41991` og disponibel serveradgangskode.
- Rigtige modelkald gennem OpenCode med `openai/gpt-6-luna`. Applikationen er ikke bundet til dette modelvalg.
- Native sessions og historik er bevaret. Fixtures ligger i testområdet; kildekodeændringer ligger i særskilte commits.
- Ingen deployment, push eller ændring af den globalt installerede Nightshift. Git-commits i fixtures oprettede kun testbaselines i det autoriserede område.
- `npm test`: **168 tests, 168 bestået**. Den automatiske suite bruger kontrollerede HTTP-servere og mocks, ikke rigtige modeller.

## Native resultater

| Forløb | Observeret resultat | Evidens i testområdet |
| --- | --- | --- |
| Durabel optagelse | Gentaget POST med samme ID gav én optagelse. Input kunne optages med resume=false og gennemføres senere. | artifacts/admission.json, artifacts/admission-completed.json |
| Supervisorrettigheder | Deny-all fjernede skrive-/shellværktøjerne fra modeladgangen, og canary-filen forblev uændret. En developer med tilladte værktøjer skrev kontrolfilen via en rigtig shell-tool. | artifacts/deny-all.json, artifacts/write-control.json |
| Developerstop → B/C | A ramte watchdoggen under en lang foreground-shellkommando. Runtime afbrød, bekræftede inaktivitet og fortsatte. B/C blev accepteret, og deres tests bestod separat. B startede 45 ms efter fejlregistreringen. | queue/results.json, artifacts/live-queue.log |
| Supervisorstop → B/C | Harnessen frøs fremdriftsobservationerne under en rigtig lang generation. Native interrupt svarede interrupted=true; B/C fortsatte og bestod. B startede 44 ms efter fejlregistreringen. | supervisor-stall/results.json, artifacts/live-supervisor-stall.log |
| Nightshift-stop efter accept | Arbejdet blev genfundet med én optagelse af originalprompten og bevaret tæller. Koden bestod, men supervisoren blokerede på utilstrækkelig evidens. Dette blev registreret som en blokering. | crash/results.json |
| Nightshift-stop under review | SIGKILL efter optagelse af supervisorprompten blev fulgt af genoptagelse i samme native sessions. Tasken blev accepteret i den ene tilladte reviewrunde; separat kodetest bestod. | crash-review-final/results.json |
| Rigtig form og permissions | Modellen oprettede en rigtig form. Efter svarbeslutningen blev runtime dræbt ved continuation-optagelsen. Samme continuation blev genfundet uden gentagelse. Fire permissions blev givet og logget; task og separat test bestod. | question/results.json, artifacts/live-question.log |
| Supervisorhandlinger | UPDATE_PLAN, PARK_TASK, RESUME_TASK og VERIFY blev hver udført én gang. A/B/C blev accepteret med 2/1/2 reviews og uændret taskindhold, prioritet og budget. Separat sluttest bestod. | controls/results.json, artifacts/live-controls.log |
| Kompaktering | OpenCode viste foreground-aktivitet. Originalt journalført ID og efterfølgende historik var tilgængelige bagefter; ingen aktivitet stod tilbage. | artifacts/compaction.json |
| OpenCode-processtop | En optaget, ikke leveret prompt overlevede SIGKILL af testserveren. Efter genstart blev samme ID genfundet. Én native user-besked blev observeret; tasken blev accepteret med én reviewrunde, og kodetesten bestod. | backend-restart-fixed/results.json |
| Queue-vækning | Et input med delivery=queue blev vækket til steer og gennemført med én native optagelse. | artifacts/queued-wake.json |

Millisekunderne er enkelte observationer, ikke ydelsesgarantier. Kontrolforløbet for supervisorhandlinger brugte betroede testinstruktioner til at anmode om bestemte gyldige handlinger. Det demonstrerer model/API/runtime-samspil, ikke selvstændig prioriteringskvalitet.

## Fejl fundet og rettet

1. **Projektplacering:** Query-parameteren directory bestemte ikke placeringen ved oprettelse. Klienten sender nu location.directory i body og afviser eksisterende sessions i forkert mappe.
2. **Reviewgrundlag:** Historikudtrækket udelod native tool-resultater. Supervisoren får nu kommando, status, output og exitkode med en fælles tekstgrænse.
3. **Inbox-vækning:** PATCH af en allerede-steered optagelse til steer gav HTTP 409. Den gren vækkes nu med samme durabelt deduplikerede prompt-ID. Queue-grenen bruger PATCH. Begge grene er afprøvet native efter rettelsen.

Det første backend-forsøg standsede tasken sikkert og annullerede dens input ved 409; det tælles ikke som en bestået recovery. Et tidligere review-harnessforsøg havde for kort ventetid. Dets efterladte worker blev stoppet eksplicit, og den udløbne deadline blev respekteret. Data fra disse forsøg er bevaret sammen med de vellykkede gentagelser.

## Automatisk fejlindsprøjtning

De 12 processtopscenarier i test/recovery.test.js bruger rigtige Node-processer og en kontrolleret HTTP-server:

- Før afsendelse, efter accept, efter gemt developerresultat og under review.
- Efter udført genoptagelse og efter udført VERIFY-beslutning.
- Under spørgsmålsbeslutningen, før svar, efter continuation-optagelse og efter native formsvar.
- Før og efter permission-reply.

De kontrollerer sessioner, instruktioner, forbrug, run-identitet, reviewtællere og fravær af gentagne effekter. Andre tests dækker konkurrerende låsejere, helper-fejl, ukendt aktivitet, tvetydige kvitteringer, configkonflikter og 16/64 **simulerede** timer med streaming.

## Fortsat udestående evidens

- Ingen rigtig 16-timers- eller weekendkørsel og ingen vurdering af produktivitetsgevinst på brugerens egne repræsentative opgaver. Lokale modeller og andre providere er ikke livevalideret her.
- Ingen OS-isolation eller atomisk serveromfattende generationslås. Native deny-all er afprøvet for de aktuelle værktøjer og model; dette er ikke en OS-sandbox.
- Backend-stoppet dækkede optaget, ikke leveret input. Aktiv modelgeneration under OpenCode-nedbrud, maskingenstart og diskfejl er ikke livevalideret.
- Mapper, sessionsforberedelse, config, state og projektfiler er ikke én samlet transaktion. Eksterne editorer deltager ikke i den lokale skrivelease.
- VERIFY delegerer til developer; uafhængig udførelse og filrevision er ikke indført under punkt 1–3.
- Historik er verificeret gennem API'et; visuel genåbning i TUI er ikke kontrolleret her.
- Runtime genstarter ikke sig selv. Brugeren starter køen igen for at genoptage checkpoints. Ingen baggrundstjeneste eller ny release er installeret.

Harnesserne er gemt under validation-20261115/scripts/. De kan sende rigtige modelprompts og overskrive fixtures og skal læses før genkørsel. De er ikke del af den automatiske suite. Testserveren lukkes efter valideringen; native sessioner og resultater bevares.
