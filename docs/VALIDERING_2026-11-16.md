# Afsluttende validering af oprettelse og aktive OpenCode-nedbrud

Den 16. november 2026 blev de to resterende konkrete punkter fra gennemgangen afsluttet inden for udviklingsplanens punkt 1–3: genoptagelse efter afbrudt mappe-/sessionsoprettelse og validering af OpenCode-nedbrud under aktiv generation. Dette supplerer [den første valideringsrapport](VALIDERING_2026-11-15.md).

Installeret OpenCode: **v2.2.5**. Liveforsøg brugte `openai/gpt-6-luna` gennem den native API på en separat localhost-server, port 41991. Modelvalget er alene testkonfiguration. Testprojekter, native sessions og resultater ligger i `~/nightshift-test/validation-20261116`. Ingen release er bygget eller installeret.

Alle **186 automatiske tests består**. Ændringerne er opdelt i tre kodecommits: `ef7d8b9` (sessionsreservation), `2c91b1b` (mappeidentitet) og `60d4943` (native afslutning og recovery). Liveharnesser er gemt i valideringsområdets `scripts/` med brugsnoter; ved arkivering er der tilføjet kontrol af procesidentitet og ledig port.

## Oprettelse kan genoptages med samme identitet

Sessionsoprettelse gemmer nu et klientvalgt native sessions-ID i konfigurationen **før** POST. En uafsluttet reservation bliver ved genoptagelse slået op med GET. Hvis sessionen allerede findes, færdiggøres konfigurationen uden endnu en oprettelse. Hvis den ikke findes, bruges samme reserverede ID. Et svar med et andet ID afvises. Dette gælder også supervisorens første oprettelse og senere genskabelse.

Native afprøvning viste, at v2.2.5 accepterer klientvalgte sessions-ID'er og returnerer samme ID ved gentagen oprettelse. I det egentlige recoveryforsøg blev en proces stoppet med SIGKILL efter oprettelsens svar, før reservationen blev afsluttet i konfigurationen. Efter genoptagelse fandtes præcis én native session, og dens ID samt opgavemappens inode var bevaret. Der blev ikke sendt modelprompts i dette forberedelsesforsøg.

Nye opgavemapper får først en journalført privat stagingsti. Mappens device/inode gemmes før en flytning til det menneskeligt læsbare navn. Flytningen bruger GNU `mv --no-clobber --no-target-directory` på Linux, og resultatets identitet kontrolleres. Et nedbrud efter flytningen kan derfor afstemmes uden at genbruge en tilfældig eksisterende mappe. Filer, symlinks og kolliderende tomme mapper bliver ikke overskrevet eller adopteret. Implementeringen bruger maskinens GNU coreutils (her 9.7).

Automatiske tests stopper rigtige processer med SIGKILL efter seks grænser: gemt mappereservation, oprettet stagingmappe før lagring af inode, gemt inode, afsluttet flytning, gemt sessionsreservation og modtaget native sessionssvar. De kontrollerer genbrug af identitet og fravær af ekstra sessioner/stagingmapper efter normal genoptagelse. Separate tests dækker en navnekollision før genoptagelsen og en tom mappe, der oprettes mellem sidste kontrol og selve flytningen. En mistet kvittering ved første supervisoroprettelse dækkes også.

Evidens: `creation-probe.json` og `preparation-live/results.json`.

## Ledig server er ikke bevis på et færdigt modelsvar

Et rigtigt SIGKILL under aktiv generation efterlod efter servergenstart:

- tom foreground-status, altså ingen aktiv generation;
- den oprindelige brugerbesked og en uafsluttet assistantbesked;
- ingen afsluttende `idle`-besked med `outcome: succeeded`;
- tom native inbox.

Nightshift kræver derfor nu både ledig foreground-status og et nyt afsluttende native succesudfald, før tekst kan leveres som et færdigt svar til review. Tidligere deltekst er ikke tilstrækkeligt. Et native `failed` eller `interrupted` bliver behandlet som en fejl, også hvis der findes tekst.

Ved ledig, uafsluttet generation kan runtime sende en afgrænset fortsættelse inden for eksisterende watchdog- og tidsgrænser. Den kontrollerer først global foreground-status og tom inbox. Recoveryforbruget og grænsen mod tidligere deltekst gemmes før afsendelsen. Tidligere deltekst bliver i den native historik, men bruges ikke som fortsættelsens færdige svar; dette er også vigtigt for supervisorens JSON-beslutninger. Et udløbet tidsbudget kan heller ikke gøre et delvist svar til en afsluttet generation.

Den automatiske suite dækker deltekst, gamle succesmarkører, fejlede/afbrudte udfald, recoveryloft, holdbar lagring før afsendelse, ventende native input og budgetudløb. HTTP-mocken blev korrigeret til det native API's faldende beskedrækkefølge og eksplicitte afslutningsmarkører.

Det første observationsforsøg ventede på ikke-tom tekst under generation og nåede ikke denne grænse. Det tæller ikke som en bestået nedbrudstest. De gennemførte liveforsøg brugte den observerbare grænse: serveren var aktiv, og en assistantbesked uden afslutning fandtes. Forsøgene beviser ikke, at API'en altid viser tekst under streaming. Problemet med tidligere deltekst dækkes deterministisk i regressionstests.

Evidens: `active-probe-before.json` og `active-probe-after.json`.

## Genoptagelse af samme arbejde efter aktivt backendnedbrud

I `active-recovery-final` blev developerens oprindelige prompt først optaget og journalført. Nightshift-processen blev stoppet, og OpenCode blev derefter stoppet med SIGKILL under bekræftet aktiv, uafsluttet generation. Begge blev startet igen kontrolleret.

Resultat:

- Den oprindelige prompt forekommer én gang i samme native developersession.
- Run-ID `active-backend-crash` og den oprindelige absolutte deadline er bevaret.
- Én journalført recoveryfortsættelse blev sendt; det er ikke en genafsendelse af den oprindelige prompt.
- Addition blev rettet og accepteret med **ét review**, som var opgavens loft.
- De oprindelige 12 sekunders bogførte indsats blev bevaret.
- En separat udførelse af `node add.test.mjs` sluttede med exitkode **0**.
- Den næste opgave blev også accepteret med ét review; `label.txt` indeholder præcis `NEXT_OK` og linjeskift.
- Ingen foreground-generation var aktiv efter forløbet.

Evidens: `active-recovery-final/before.json`, `after-restart.json`, `state.json`, `runtime.log` og `results.json`.

## OpenCode-nedbrud mens Nightshift fortsat kører

I et særskilt forsøg blev kun OpenCode stoppet under aktiv generation. Nightshift var ikke pauset eller stoppet af harnessen. API-forbindelsen fejlede, og runtime kunne derfor ikke afstemme den native aktivitet. Den registrerede en synlig driftsblokering og stoppede uden flere prompts.

Efter kontrolleret genstart af server og runtime:

- den berørte opgave forblev `needs_human_review`, med nul reviews og uden falsk accept;
- den oprindelige developersession havde stadig kun én brugerbesked;
- køens næste opgave blev udført og accepteret;
- blokeringen blev ryddet efter afstemning, og foreground-status var tom ved afslutning.

Dette dokumenterer sikker standsning og senere køfortsættelse. Det er **ikke automatisk genstart eller automatisk genoptagelse af den fejlede opgave**. Den funktionalitet hører fortsat til planens punkt 7. En task med journalført fejlet kald genafsendes ikke blindt.

Evidens: `backend-only-crash/stopped.json` og `backend-only-crash/results.json`.

## Resterende grænser

De konkrete oprettelses- og aktive backendnedbrudsgrænser ovenfor er nu implementeret og afprøvet. Der mangler stadig faktisk 16-timers-/weekenddrift på repræsentative opgaver. Maskingenstart, strømsvigt og diskfejl er ikke valideret. Config, state og projektfiler er ikke én samlet transaktion. En bevidst ændret eller fjernet reservation/mappe kan kræve manuel gennemgang; runtime gætter ikke på ejerskab.

Der er fortsat ingen atomisk serveromfattende lås, OS-sandbox for supervisoren eller uafhængig runtimeudførelse af `VERIFY`. De tidligere dokumenterede afgrænsninger gælder. Alle testservere blev stoppet efter forsøgene; native historik og testartefakter er bevaret.
