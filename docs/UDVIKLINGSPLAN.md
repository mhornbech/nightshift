# Prioriteret udviklingsgrundlag for Nightshift

Vurderet 15. november 2026 mod commit `a802e51` og revideret efter brugerens fem afklaringer. Planen beskriver kommende udvikling; den ændrer ikke applikationens runtime og opretter ingen Nightshift-tasks.

Punkt 1–3 er implementeret og afprøvet med kontrollerede native forløb, processtop og OpenCode-genstart. Den 16. november blev afbrudt mappe-/sessionsoprettelse og nedbrud under aktiv modelgeneration også håndteret og valideret. Se [implementeringsstatus](IMPLEMENTERINGSSTATUS.md), [den første valideringsrapport](VALIDERING_2026-11-15.md) og [opfølgningen](VALIDERING_2026-11-16.md). Virkelig 16-timers-/weekenddrift og de øvrige anførte grænser er fortsat udestående evidens.

**Produktmål og fastlagte beslutninger**

Nightshift skal skabe mest muligt anvendeligt arbejde uden menneskelig involvering gennem en normal arbejdsperiode på cirka 16 timer eller gennem en weekend. Opgavetypen kan variere frit. Den vigtigste prioritering er, at et problem i én task ikke forhindrer arbejdet på de øvrige kørbare tasks.

Supervisoren må ikke ændre opgavens indhold eller indføre afhængigheder, som ikke allerede er eksplicit beskrevet i opgavebeskrivelsen. Den må ændre driftsstatus og propagere en blokering gennem en sådan eksplicit afhængighed. Interne planer, konkrete instruktioner og forslag til forbedringer skal forblive inden for den uændrede opgave. Der gives ikke mandat til at oprette nye tasks, udvide scope eller omprioritere brugerens kø.

Når opgavens mål er opfyldt, og en eventuel minimumstid er nået, skal Nightshift gå videre til næste kørbare task. Hvis minimumstiden ikke er nået, skal supervisoren foreslå yderligere relevante forbedringer eller kontroller inden for opgaven. Det giver ikke tilladelse til at opfinde krav, overskride maksimumgrænser eller fremstille manglende indsats som udført. En konflikt mellem minimumstid og Max reviews, maksimal tid eller run-deadline skal fremgå af resultatet, og køen skal fortsætte, når den aktive generation er afklaret.

Max reviews er brugerens grænse for antal faglige reviewrunder. Blank betyder ingen grænse. Læseanmodninger inden for et review er ikke selvstændige reviewrunder; driftstjek og permission-håndtering er heller ikke reviews. Accept i den sidste tilladte runde er fortsat et accepteret resultat. Et reviewloft begrænser ikke i sig selv varigheden af en enkelt generation, kontrol eller reviewrunde; derfor er watchdog og håndtering af manglende fremdrift stadig nødvendige.

Nightshift skal være uafhængig af bestemt hardware, model, provider, kontekstlængde og inferensserver. Al modelstyring går fortsat gennem OpenCode. GPU/VRAM eller en bestemt Ollama-konfiguration er ikke forudsætninger for at bruge applikationen eller for at implementere planen. Kapacitetsmålinger kan være valgfri diagnostik og må ikke blive hårde produktbindinger.

Brugeren har afklaret, at OpenCode selv må styre sine subagents; dette skal supervisoren ikke håndtere. Nightshift sekventerer developerens hovedforløb og supervisoren ud fra native foreground-status. Nightshift skal ikke opbygge child-agentorkestrering, ressourcebudgettering eller en separat modelkø for subagents. Det giver ingen binding til bestemt hardware, provider eller inferensserver. Native statuskontrol bevares over for andet manuelt/eksternt forgrundsarbejde; den er ikke en serveromfattende lås.

**Arbejdsdeling mellem supervisor og runtime**

Supervisoren skal have et lille sæt afgrænsede handlinger i Nightshift. Den foretager tekniske vurderinger og vælger næste relevante handling. Runtime udfører handlingerne, håndhæver brugerens grænser og sørger for konsistent tilstand. Denne arbejdsdeling giver situationsbestemt styring og begrænser behovet for en fast beslutningsregel for hver faglig situation.

| Situation | Supervisorens mandat | Runtimeansvar |
| --- | --- | --- |
| Manglende faglig fremdrift | Skift tilgang inden for opgaven, eller parkér med en konkret begrundelse | Gem forsøg og evidens, bevar budgetter og frigiv køen kontrolleret |
| Genoptagelse | Anmod om fortsættelse af eksisterende arbejde | Afstem native status og historik før ny afsendelse |
| Eksplicit afhængighed | Identificér det beskrevne forhold og propagér blokeringen | Kontrollér taskreference og tekstgrundlag, gem afledt status og genvurdér ved ændringer |
| Næste task | Vælg næste kørbare task i brugerens eksisterende rækkefølge | Spring blokerede tasks over uden at omskrive prioritet eller indhold |
| Minimumstid ikke nået | Foreslå konkrete forbedringer eller kontroller inden for opgaven | Mål indsatsen, håndhæv maksimumgrænser og registrér udfaldet |
| Målet opfyldt og minimumstid nået | Afslut og overdrag til køen | Gem resultat og fortsæt til næste kørbare task |
| Supervisoren svarer ikke | Ingen modelvurdering kan forventes | Watchdog og kontrolleret afstemning skal kunne håndtere forløbet uden supervisorens hjælp |

Første værktøjer bør være status/evidens, `VERIFY`, `UPDATE_PLAN`, `PARK_TASK` og `RESUME_TASK`. Et afgrænset værktøj til at registrere en eksplicit afhængighed skal kræve kildehenvisning til den aktuelle opgavebeskrivelse. `UPDATE_PLAN` ændrer intern arbejdsstatus; det må ikke kunne redigere opgavebeskrivelsen eller brugerens krav. Der skal ikke være et generelt værktøj til fri opgaveredigering eller oprettelse af nye afhængigheder.

Genoptagelse, et nyt løsningsforsøg og genstart af en tjeneste er forskellige operationer. Automatiske forsøg må ikke nulstille opgavens brugte tid, reviewtæller eller kravbaseline. En bred servergenstart, som kan påvirke manuelt arbejde og andre sessions, hører ikke til det første værktøjssæt. Automatiske developer-permissions og deres logning bevares. Supervisoren kan fortsat være skrivebeskyttet over for projektfiler, mens godkendte Nightshift-handlinger ændrer driftsstatus.

**Grundlag for prioriteringen**

Alle 103 eksisterende tests bestod ved kodegennemgangen. De dækker deterministiske forløb og mock-HTTP-servere; den automatiske suite bruger ingen rigtig model. `DOCS.md` (tidligere README) beskriver tidligere liveforsøg, men den henviste `docs/HANDOVER.md` findes ikke i dette checkout. Automatisk permission-grant, supervisorbesvarede spørgsmål og valgfri Max reviews er allerede implementeret; planen skal styrke dem og deres samspil med køen.

Brugerens afklaringer flytter køens fortsættelse, begrænsede styringsværktøjer og genoptagelse foran en større udbygning af verifikation. Ny evidensindsamling skal understøtte review inden for brugerens eksisterende grænser. Et stort benchmark- eller rapporteringsprojekt skal ikke være forudsætning for at rette konkrete stopklodser.

Fra første leverance registreres derfor let: task/run/handling, relevant native session, faktisk fremdrift, hvorfor en task blev parkeret, tid indtil næste kørbare task og samlet uproduktiv ventetid. Følg også anvendelige resultater, falske accepter og menneskeligt efterarbejde. Afprøv korte fejlsituationer og derefter 16-timers- og weekendforløb på varierende opgavetyper. Sammenlign efterhånden med OpenCode alene på samme opgaver og konfiguration. Målingerne er tværgående arbejde og skal justere nedenstående rækkefølge efter erfaring.

M og L angiver relativ kompleksitet, ikke kalenderestimater. Store opgaver bør opdeles i mindre leverancer. Der er ingen dokumenteret effektstørrelse, som kan retfærdiggøre et løfte om en bestemt produktivitetsgevinst.

| Rang | Udviklingsopgave | Primær gevinst | Omfang | Vigtige afhængigheder |
| --- | --- | --- | --- | --- |
| 1 | Afgræns stop og fortsæt til næste kørbare task | Én fejl må ikke koste resten af arbejdsperioden | M–L | Afklaring af native sessionsadfærd |
| 2 | Afgrænsede styringsværktøjer til supervisoren | Fleksibel styring inden for uændret opgave | M | 1 |
| 3 | Holdbar genoptagelse og afstemning af API-handlinger | Bevar arbejdet efter udfald | L | 1–2 |
| 4 | Bedre fremdriftsdiagnose og begrænset recovery | Undgå både falske stalls og endeløse gentagelser | M | 1–3 |
| 5 | Håndtér eksplicit beskrevne afhængigheder | Propagér blokering uden at standse uafhængige tasks | M | 2–3 |
| 6 | Bevar arbejdsviden gennem lange kontekster | Hold mål og fund intakte over 16 timer eller en weekend | M | 3 |
| 7 | Drift uafhængigt af dashboardet | UI eller procesgenstart må ikke miste forløbet | M | 1, 3–4 |
| 8 | Aktuel og uafhængig verifikation inden for reviewbudgettet | Forbedr reviewets grundlag uden ekstra krav | M–L | 2–3 |
| 9 | Valgfrie milepæle og bevarelse af delresultater | Støt større opgaver uden at omskrive dem | M | 2, 6, 8 |
| 10 | Brugerautoriserede arbejdsperioder og tidsplaner | Start og afslut lange forløb automatisk | M | 3, 7 og livevalidering |
| 11 | Valgfrit modelvalg pr. rolle | Fleksibilitet gennem OpenCode | S–M | 2, 6 |
| 12 | Vedvarende overlevering og enkel historik | Hurtig overtagelse og forklaring på hvert udfald | M | 3, 8; minimumsrapport fra første leverance |

**1. Afgræns stop og fortsæt til næste kørbare task**

Leveret kerne: tasklokale fejl, bekræftet interrupt/inbox-afstemning, afgrænset ventetid og synlig blokering ved ukendt aktivitet. Native developer- og supervisorstop er afprøvet med B/C bagefter. Langtidskriteriet nedenfor er endnu ikke dokumenteret med en rigtig arbejdsnat.

Skeln mellem opgaveblokering, opbrugt budget, midlertidig driftsfejl og en reelt uafklaret aktiv generation. Køen skal fortsætte i brugerens rækkefølge efter håndterbare fejl og afsluttede tasks. Ingen enkelt prompt-, tool-, review- eller recoveryfase må kunne efterlade resten af køen i en ubeskrevet, ubegrænset ventetilstand.

En task, der stadig genererer i OpenCode, frigiver ikke modelressourcer blot ved at få status parkeret. Afstem eller afbryd det berørte forløb kontrolleret, og verificér inaktivitet før næste generation efter den aktuelle samtidighedspolitik. Hvis det ikke kan gøres sikkert, er det en konkret driftsblokering af hele køen; den skal fremgå tydeligt. Supervisorens eget stall skal kunne håndteres af runtime, fordi den ikke kan forventes at kalde et recoveryværktøj, mens den selv hænger.

Max reviews og eventuelle tidsgrænser skal respekteres. Der indføres ikke en skjult ny grænse for nyttige reviewrunder. Stilstand og gentagen manglende fremdrift kræver en særskilt, dokumenteret håndtering. Validér native hovedforløb, tool- og kompakteringsaktivitet med den installerede OpenCode-version. Subagents styres af OpenCode og skal ikke have et særskilt Nightshift-køsystem. Verificér samtidig, at supervisorens værktøjsbegrænsning faktisk forhindrer projektændringer; en gemt deny-regel er ikke dokumentation for OS-isolation.

Færdig når A kan fejle eller parkere, hvorefter uafhængig B og C gennemføres i korrekt rækkefølge; dæk også stall i supervisoren, spørgsmål, fejl ved sessionforberedelse og en generation, som endnu ikke er stoppet. Mål tiden fra fejlen til næste kørbare task, og gennemfør både fejlindsprøjtning og et længere native forløb.

Kodegrundlag: [watchdog og promptforløb](../src/engine.js#L199), [venten på aktivitet](../src/engine.js#L151), [fejlklassificering](../src/engine.js#L418), [supervisorrettigheder](../src/engine.js#L188).

**2. Afgrænsede styringsværktøjer til supervisoren**

Implementeret: `UPDATE_PLAN`, `PARK_TASK`, `RESUME_TASK` og developer-delegeret `VERIFY` med taskversionskontrol, logning og bevarelse af forbrug. Genoptagelse følger brugerens eksisterende prioritet. Status og native tool-evidens indgår i reviewgrundlaget. Alle fire handlinger er afprøvet med en rigtig model i et kontrolleret protokolforløb. Uafhængig verifikation i punkt 8 er fortsat en senere udbygning.

Eksponér de små handlinger fra mandatet ovenfor gennem et valideret interface. Modellen skal modtage struktureret status og kunne vælge parkering, genoptagelse, verifikation og ændring af intern fremgangsmåde. Koden kontrollerer gyldige tilstandsskift, brugerens grænser og faktisk effekt, så vi undgår mange hårdkodede faglige beslutningsregler.

Opgavebeskrivelse, scope, prioritet og budgetter skal være utilgængelige for redigering gennem supervisorens værktøjer. Interne planer og næste instruktion må ikke fungere som en skjult ny opgavebeskrivelse. Gem taskversion, handling, begrundelse og resultat, og afvis en handling, hvis brugeren har ændret tasken, så beslutningsgrundlaget ikke længere gælder. En genoptagelse skal bevare brugt budget og reviewtæller.

Færdig når supervisoren kan parkere en task og senere anmode om sikker genoptagelse, mens forsøg på scopeændring, prioritetsskift eller nulstilling af forbrug bliver afvist og logget. Almindelig drift må ikke kræve nye menneskelige godkendelser ved hvert skridt.

Kodegrundlag: [eksisterende strukturerede reviewhandlinger](../src/engine.js#L333), [aktuel Genstart med nulstilling](../src/web.js#L366).

**3. Holdbar genoptagelse og afstemning af API-handlinger**

Ved planens start fandtes atomisk erstatning af JSON-filer og en journal for interactions, men ingen fuld afstemning af runtimefase, developer-/supervisorprompts og native resultater. Nu er genoptagelsen implementeret med stabile besked- og sessions-ID'er, fase-checkpoints, interaktionsafstemning, ejeridentitet for proceslåse, beskyttede configopdateringer og journalført mappeoprettelse. Native succesudfald kræves før review, så ledig status efter et backendnedbrud ikke gør et delvist svar færdigt. De konkrete processtopscenarier og resterende grænser fremgår af [den første rapport](VALIDERING_2026-11-15.md) og [opfølgningen](VALIDERING_2026-11-16.md). Dashboardets levetid og automatisk procesgenstart er fortsat punkt 7.

Gem en handlingjournal med stabil identitet, taskversion, session, fase, afsendelsesforsøg, kvittering og observeret resultat. Ved opstart afstemmes journal, historik og serveraktivitet før gentagelse. Verificér installeret API-understøttelse af entydig optagelse; en timeout på et POST betyder ikke, at handlingen ikke blev udført. Læsekald kan få afgrænsede retries, mens uafklarede afsendelser skal undersøges.

Adskil Genoptag fra Genstart og bevar kravbaseline, næste instruktion, brugt tid og reviewtæller. Håndtér samtidige state-/configændringer uden tab. Et bestemt databaseprodukt er ikke et krav; vælg transaktioner eller journalformat ud fra den nødvendige konsistens. Køventetid skal være synlig særskilt fra indsats på tasken, så venten ikke fejlagtigt opfylder minimumstid.

Færdig når kontrollerede processtop før og efter serveraccept samt under review og formsvar kan genoptages uden dobbeltarbejde, tabte indstillinger eller nulstillede budgetter. En lås må kun genvindes efter dokumenteret fravær af ejeren og afstemning med OpenCode.

Kodegrundlag: [låsefil](../src/safety.js#L32), [tilstandslagring](../src/core.js#L173), [promptafsendelse](../src/core.js#L136), [interactionjournal](../src/interactions.js#L38).

**4. Bedre fremdriftsdiagnose og begrænset recovery**

Den nuværende fremdriftssignatur bruger besked-ID, antal tekstdele og completiontid. Mere tekst i en eksisterende del ændrer ikke nødvendigvis signaturen. Brug native tekst-, reasoning-, tool-, kompakterings- og completionhændelser sammen med statusafstemning. Den officielle eventstream kan miste hændelser ved afbrudt forbindelse og kan derfor ikke stå alene som sandhed eller genoptagelsesjournal. [OpenCode API](https://opencode.ai/docs/api).

Reparér ugyldigt supervisorformat med få afgrænsede korrektioner uden at gensende udviklerens oprindelige prompt. Gør spørgsmålshåndteringen robust ved flere samtidige forms, afbrydelse og mistet kvittering. Koden fanger nu én form før interrupt og vender tilbage efter dens besvarelse; øvrige spørgsmål må ikke tabes, hvis interrupt annullerer dem sammen.

Giv supervisoren historik over gentagne fejl, afprøvede hypoteser og instruktioner. Den skal vælge en konkret anden tilgang, når arbejdet gentager sig uden udbytte. Hvis den ikke finder en brugbar vej, skal tasken parkeres med konkret årsag, så køen kan fortsætte. Undersøgelse kan være fremdrift uden filændringer. Recoveryforsøg skal være begrænsede og må ikke nulstille de samlede grænser eller tilsammen opsluge weekenden.

Færdig når langsom streaming og lange nyttige kontroller ikke fejlagtigt stoppes, reelle stalls håndteres, ugyldige svar kan repareres, og gentagne mislykkede løsninger fremkalder strategiskift eller parkering. Samme test skal vise, at næste kørbare task får mulighed for at arbejde.

Kodegrundlag: [fremdriftssignatur](../src/engine.js#L229), [generisk continue](../src/engine.js#L246), [formoverdragelse](../src/interactions.js#L106).

**5. Håndtér eksplicit beskrevne afhængigheder**

Supervisoren må identificere og registrere en afhængighed, når den allerede står udtrykkeligt i opgavebeskrivelsen. Gem referencen til den eksisterende task og det relevante tekstuddrag fra den aktuelle beskrivelse som afledt metadata. Registreringen må ikke omskrive opgaven eller tilføje en fagligt sandsynlig, men ubeskrevet afhængighed. En almindelig intern implementeringsrækkefølge er ikke i sig selv en ny afhængighed mellem Nightshift-tasks.

Hvis A eksplicit afhænger af B, og B er blokeret, må A også blokeres med en forklaring, der peger på B. En ikke-opfyldt afhængighed er ikke løst, blot fordi B har brugt sit budget. Når det krævede resultat senere foreligger, kan en task med en rent afledt afhængighedsblokering blive kørbar igen i sin eksisterende prioritet. Andre blokeringer må ikke fjernes automatisk af den grund.

Tvetydige referencer og cirkler skal forklares for de berørte tasks uden at standse uafhængigt arbejde. Hvis brugeren ændrer beskrivelsen, skal den afledte registrering genvurderes. Tilføj ikke fri `dependsOn`-redigering til supervisoren, skjult omprioritering eller et separat obligatorisk planlægningsskema for brugeren.

Færdig når en eksplicit A→B-blokering forplanter sig og senere kan ophæves korrekt, uafhængig C stadig kører, og et forslag til en ubeskrevet afhængighed bliver afvist.

Kodegrundlag: [kø og terminale tilstande](../src/engine.js#L361), [nye tasks i aktiv kø](../src/engine.js#L451).

**6. Bevar arbejdsviden gennem lange kontekster**

Supervisor-sessionen genbruges på tværs af tasks og projekter. Reviewkontekst sendes igen ved læseanmodninger, native historik hentes i et begrænset vindue, og supervisorens historiklæsning beskærer teksten. Det er utilstrækkeligt som eneste hukommelse for et vilkårligt 16-timers- eller weekendforløb.

Gem kort arbejdsstatus pr. task: uændret mål, verificerede fund, åbne spørgsmål, afkræftede hypoteser og næste skridt. Adskil fakta, antagelser og beslutninger med henvisning til kilderne. Hent relevante ændringer og filudsnit frem for at gentage alt, og afmærk taskgrænser, så andre projekters antagelser ikke glider ind.

Brug OpenCodes eksisterende kompaktering, hvor installeret version understøtter den. Dokumentationen beskriver, at kompaktering kan miste detaljer, så krav og evidens skal bevares særskilt. Der skal ikke bygges en konkurrerende samtalemotor eller kræves en bestemt kontekststørrelse. [OpenCode compaction](https://opencode.ai/docs/compaction/).

Færdig når flere kompakteringer og projektskift ikke medfører glemte krav eller gentagelse af afkræftede løsninger. Bevar native sessioner og deres historik.

Kodegrundlag: [historikvindue](../src/core.js#L131), [supervisorhistorik](../src/engine.js#L327), [reviewkontekst](../src/engine.js#L337).

**7. Drift uafhængigt af dashboardet**

Lad en lokal baggrundstjeneste eje runtimeforløbet, så dashboardet kan tilslutte sig igen. Lukning af browser eller genstart af UI skal ikke miste styringen af det eksisterende arbejde. Byg oven på handlingjournal og genoptagelse; en procesmanager må ikke bare genstarte hen over en uafklaret native handling.

Skeln mellem at afslutte igangværende arbejde og at afbryde nu. Vis faktisk aktivitet frem for kun en lokal boolean. Håndtér maskingenstart og manuel OpenCode-aktivitet gennem samme afstemning. Stop og overlevering skal vise, om en session fortsat arbejder.

Færdig når dashboard- og runtimegenstart bevarer task-/sessionidentitet og de øvrige kørbare tasks kan fortsætte efter afstemning. Funktionen skal kunne fungere gennem både en arbejdsnat og en weekend uden særlige hardwarekrav.

Kodegrundlag: [UI/OpenCode-levetid](../src/cli.js#L92), [dashboardets processtatus](../src/web.js#L253), [run-child](../src/web.js#L491).

**8. Aktuel og uafhængig verifikation inden for reviewbudgettet**

Nightshift har fil- og Git-læsning, men ingen selvstændig verificeringsfunktion, der binder kørte kontroller til den kode, der godkendes. Git-evidensen medtager heller ikke automatisk indhold af nye filer eller staged ændringer, og store resultater beskæres.

Tilføj navngivne, godkendte kontroller gennem supervisorens værktøjssæt. Runtime gemmer udførelse, exitkode, relevant output og filrevision; brug filmanifest også uden Git. Registrér eksisterende fejl før ændringen, og skeln mellem fejlet, ikke kørt, forældet og ikke anvendelig kontrol. Supervisoren kan konkretisere opgavebeskrivelsens krav, men må ikke opfinde nye acceptkrav, svække de oprindelige eller kræve generel perfektionering af projektet.

Verifikation skal indgå i de eksisterende grænser for indsats og reviews. Når opgaven er accepteret, og minimumstiden er nået, fortsætter køen. Er minimumstiden ikke nået, skal supervisoren foreslå konkrete relevante forbedringer eller kontroller inden for opgaven. De ekstra forslag ændrer ikke beskrivelsen og er underlagt maksimumgrænserne. Et nået reviewloft med utilstrækkelig evidens giver et tydeligt uafklaret resultat og næste kørbare task, ikke en falsk accept eller automatisk ekstra runde.

Færdig når en forkert færdigmelding, et forældet testresultat og en overset staged/ny fil håndteres korrekt inden for budgettet. Test både accept i sidste tilladte review og minimumstid, der ikke kan opfyldes før en maksimumgrænse.

Kodegrundlag: [reviewkontekst](../src/engine.js#L333), [Git-evidens](../src/safety.js#L48), [minimumsindsats](../src/engine.js#L402), [reviewloft](../src/engine.js#L414).

**9. Valgfrie milepæle og bevarelse af delresultater**

Større opgaver kan have en intern plan som reproduktion → rettelse → regressionstest. Supervisoren må justere fremgangsmåden efter fund, mens opgavens indhold og grænser er uændrede. Små opgaver skal kunne udføres uden en ekstra planlægningsrunde.

Registrér verificerede milepæle og bevar den senest verificerede filtilstand, så et senere mislykket forsøg ikke gør tidligere gode resultater uidentificerbare. Begynd med interne snapshots/manifest; indfør ikke automatiske commits, branches, destruktiv reset eller gendannelse oven i brugerens eksisterende ændringer. En senere automatisk tilbageføring kræver en præcis ejerskabsmodel.

Færdig når store tasks kan afleveres i verificerede trin, og planen hverken tilføjer nye krav, nye tasks, ubeskrevne afhængigheder eller ekstra budget. Intern opdeling kan fortsat udføres af OpenCode.

Kodegrundlag: [den nuværende hele-task-cyklus](../src/engine.js#L384).

**10. Brugerautoriserede arbejdsperioder og tidsplaner**

Tilføj enkel planlagt start og afslutning til den uafhængige runtime. Understøt cirka 16 timer og brugerdefinerede weekendvinduer uden at hardcode deres længde eller antage en bestemt opgavetype. En planlagt livekørsel skal være autoriseret af brugeren og bestå den validerede preflight.

Håndtér deadlines, sommertid, oversprungne vinduer og maskingenstart. Hvis køen er færdig tidligere, skal Nightshift afslutte frem for at opfinde arbejde til resten af vinduet. Ved deadline skal igangværende arbejde afstemmes og afleveres med præcis status.

Færdig når planlagte forløb kan starte og afslutte kontrolleret, og deadlines ikke kan omgås gennem recovery eller genoptagelse. Aktivering af unattended tidsplaner kræver dokumenteret langtidsdrift og sikker genoptagelse.

Kodegrundlag: [CLI-levetid](../src/cli.js#L92), [rundeafslutning](../src/engine.js#L468).

**11. Valgfrit modelvalg pr. rolle**

Gør supervisorens model til et særskilt valgfrit valg gennem OpenCode, og bevar eksisterende developer-sessioners model. Alle funktioner skal have fornuftig adfærd uden særskilt tuning til GPU, VRAM, kontekstlængde eller provider. Modelvalg og valgfri diagnostik er indstillinger og observationer, ikke produktforudsætninger.

Mål eventuelt forskellige rollemodeller og reviewets tidsandel, men lad ikke tuning forsinke rettelsen af køens stopklodser. Automatisk fallback til en ekstern model kræver en på forhånd valgt politik. Udskyd automatisk modelrouting og ensemblesystemer.

Færdig når faktisk model er synlig pr. rolle og kan vælges uden at ændre Nightshifts kernefunktioner eller tale direkte med inferensserveren.

Kodegrundlag: [supervisormodel](../src/engine.js#L188), [taskmodel ved sessionoprettelse](../src/engine.js#L84).

**12. Vedvarende overlevering og enkel historik**

Gem resultat pr. task/run med opfyldte krav, relevant evidens, stopårsag, brugt indsats, afhængighedsblokeringer og næste skridt. Vis især hvilke tasks der faktisk blev bearbejdet, hvilke der blev sprunget over, og om ventetid forhindrede køens fortsættelse. Bevar et deterministisk minimum, hvis supervisoren ikke kan skrive afsluttende rapport.

Den nuværende rapport bruger status, sidste begrundelse og de seneste 15 events; state har kun de seneste 500 events, og reset fjerner den aktuelle rapport. Gem relevante runartefakter, så et weekendforløb stadig kan forklares bagefter. Enkel feedback om anvendelighed og efterarbejde kan forbedre prioriteringen. Grundlæggende data og minimumsrapport starter i første leverance; denne opgave gælder den fulde historik og grænseflade.

Færdig når brugeren hurtigt kan overtage det samme native arbejde og forstå alle afsluttede, parkerede og uafklarede tasks, også efter reset.

Kodegrundlag: [rapportinput](../src/core.js#L191), [modelskrevet overlevering](../src/engine.js#L293), [reset](../src/web.js#L483).

**Anbefalet første leverance**

Byg ét samlet forløb med let måling fra starten: En task går i stå; supervisoren kan forsøge afgrænset recovery eller parkering; runtime bevarer opgaveindhold og forbrug, afstemmer generationen og fortsætter til de næste kørbare tasks. Supervisorens eget stall skal også dækkes. Tilføj derefter sikker genoptagelse efter processtop og eksplicit afhængighedsblokering. Afprøv de enkelte fejl kontrolleret og derefter på længere native forløb. Udbyg evidens, kontekstbevaring og driftsuafhængighed uden at gøre en stor test- eller analyseplatform til forudsætning.

**Uden for den godkendte retning**

Supervisoren skal ikke kunne omskrive opgaver, oprette nye topniveau-tasks, opfinde afhængigheder, omprioritere brugerens kø eller forøge budgetter. Fortsat udskudt er generel agentplatform, parallel generering som standard, automatisk modelensemble, automatisk deployment, obligatoriske Git-worktrees og store dashboards. Bevar native historik, automatiske developer-permissions, valgfri Max reviews og brugerens minimumstid. Løsningen skal kunne anvendes med de modeller og den hardware, OpenCode understøtter.
