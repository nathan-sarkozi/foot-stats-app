# Actualisation RBFA depuis le PC

Node.js 24.11+ et les dépendances du projet déjà installées. Aucun service Next.js
n’est nécessaire. Le script n’importe ni `.env.local`, ni client Auth, ni cron.

## Première configuration

Créer dans Supabase → Account → Access Tokens un **jeton personnel limité au seul
projet `fdxqvmnbignrmjpdnmsr`**, avec une expiration choisie :

- Phase A, simulation : Project Settings **Read**, Database **Read**.
- Phase B, après accord pour écrire : Project Settings **Read**, Database **Read-write**.

Ne pas utiliser les clés anon, publishable, secret ou service_role de l’application.
Aucune permission de configuration, secrets, migrations, Auth ou Storage nécessaire.
Le droit Database reste plus large que la table : le jeton doit rester sur le PC.
Les jetons personnels n’offrent pas ici un droit SQL limité à une table ; un vrai
rôle DB spécialisé nécessiterait un autre chantier et n’est pas créé par cet outil.

```sh
npm run rbfa:refresh -- --configure
```

La saisie est masquée. Le jeton est stocké dans `.env.rbfa-refresh.local.json`
(mode 0600, propriétaire courant, liens symboliques refusés). Ce chemin est déjà
ignoré par `.gitignore` (`.env*`) et n’est pas un nom de fichier chargé par Next.js.
`--configure` peut remplacer proprement un jeton expiré ou le jeton Read de la
simulation ; il ne contacte aucune base et ne change aucune permission distante.
Ne jamais coller le jeton dans un argument de commande ou dans le chat.
Sans fichier, le script demande le jeton à chaque lancement et le garde en mémoire.

## Simulation, sans écriture possible

```sh
npm run rbfa:refresh -- --dry-run
```

Option de rapport **sans secret ni corps JSON brut**, pour transmettre le résultat :

```sh
npm run rbfa:refresh -- --dry-run --report /tmp/footstats-rbfa-refresh-dry-run.json
```

Ne pas relancer une sonde en erreur sans examen. Ce fichier de rapport n’est jamais
relu comme source de données. Chaque lancement refait les requêtes RBFA.
Le transport dry-run ne possède aucune méthode `apply` ; ses lectures SQL utilisent
l’endpoint Management API `/database/query/read-only`.

## Après validation de la phase B seulement

```sh
npm run rbfa:refresh
```

Le programme confirme le projet via l’API officielle, lit uniquement les deux caches
et leurs métadonnées SQL, fait au maximum **quatre POST directs séquentiels** vers
`https://www.rbfa.be/graphql` (20 secondes chacun, corps JSON compris), puis affiche
les rencontres et les séries réellement reçues. Aucun cookie/proxy/retry.
Taper **ACTUALISER** confirme l’unique écriture. Tout autre texte annule.

Une transaction SQL anonyme (`DO`) verrouille les deux lignes dans un ordre stable,
revalide le schéma et compare chaque JSON et `updated_at` au snapshot initial.
Elle met à jour les deux caches existants et vérifie le résultat avant validation.
Pas d’INSERT, DELETE, changement RLS, rôle, fonction permanente ni migration.
Un troisième cache reste inchangé. Une ligne absente ou un trigger/règle/FK inattendu
arrête le programme : aucun contournement ni désactivation automatique.

Les deux réponses de chaque équipe doivent être valides, ainsi que l’autre équipe,
sinon **aucune écriture**. Les données inchangées ne sont pas dupliquées ; `updated_at`
est renouvelé parce que les **deux** ressources ont réellement été revérifiées.
C’est une fraîcheur de contrôle, pas une date de changement des scores.
L’écriture se fait via l’API SQL officielle Supabase, actuellement **bêta** :
<https://supabase.com/docs/reference/api/v1-run-a-query>.
Aucun accès CLI ou renouvellement de rôle technique n’est utilisé.

Après toute tentative, même si la réponse HTTP est vide, inattendue ou perdue, une
relecture indépendante compare les deux lignes complètes aux valeurs attendues et
aux snapshots initiaux. Elle peut confirmer les valeurs, constater les snapshots
initiaux, signaler un conflit ou rester incertaine si la lecture échoue. Dans ces
trois derniers cas, le code de sortie est non nul et aucune écriture n'est relancée.
La réponse HTTP seule ne prouve pas le résultat. Une relecture ne prouve pas non
plus qu'aucune autre écriture n'a eu lieu avant ou après cette lecture.

En cas de résultat non confirmé, conserver le diagnostic affiché et inspecter dans
le SQL Editor, en lecture seule, les deux lignes et leurs dates :

```sql
SELECT team_id, updated_at, upcoming_match, rankings
FROM public.rbfa_cache
WHERE team_id IN ('368465', '368464')
ORDER BY team_id;
```

Comparer à la présentation affichée avant confirmation et analyser tout écart avant
une nouvelle exécution manuelle. `--report /tmp/footstats-rbfa-result.json` peut
conserver un diagnostic sans secret (fichier privé, sans écrasement). La sauvegarde
du projet reste une précaution distincte ; le script ne prétend pas en créer une.

## Séries et absences

Le périmètre explicite et les séries se règlent dans `scripts/lib/rbfa-refresh-core.mjs` :

| Équipe | ID | Série actuelle | Historique |
|---|---|---|---|
| Réserves | 368465 | CHP_131655 | CHP_130708 |
| U19 | 368464 | CHP_133495 | CHP_133494 |

Le premier tableau d’un tableau JSON n’est plus une preuve de compétition. Le script
sélectionne la série actuelle par ID et un tableau `generalRanking` contenant
l’équipe. À défaut, seul le premier tour explicitement identifié est conservé comme
historique. L’interface affiche la série et avertit que le classement actuel manque.
Les caches anciens sans métadonnée gardent « Compétition non identifiée ».
Les numéros de matricule omis par le nouveau hash sont conservés uniquement pour
le même couple équipe/club. Aucun score ancien n’est réinjecté dans un nouveau tour.

`upcomingMatch: null` valide signifie absence confirmée et peut remplacer l’ancien
match. Champ absent, erreur GraphQL, réponse partielle, mauvais hash, timeout ou match
certainement passé : arrêt sans remplacement. Les dates sans offset sont conservées
**telles quelles**, avec avertissement ; aucun fuseau belge n’est inventé.

Si aucun classement n’est reçu mais qu’un historique est présent, il reste préservé
et **tout le lot est suspendu**, pour éviter de rajeunir cet historique grâce au seul
prochain match. Une absence valide peut être stockée comme null lorsque le cache ne
contient déjà aucun classement. Une synchronisation partielle exige une décision et
éventuellement un horodatage par ressource ; elle n’est pas implémentée.

## Désactivation du mécanisme précédent

Le changement local retire seulement `/api/cron/rbfa` de `vercel.json`, la route RBFA
et le service ScraperAPI. Le cron keep-alive et ses secrets restent inchangés.
Le cron distant **reste actif tant que ce code n’est pas publié ou qu’il n’est pas
explicitement désactivé dans Vercel**. Ne pas supprimer ses variables maintenant.
Après la publication autorisée, vérifier les tâches Vercel, l’absence de route RBFA,
la présence du keep-alive et l’affichage des deux équipes. SCRAPER_API_KEY ne sera à
retirer qu’après cette confirmation ; ne pas effacer les secrets des autres crons.

## Vérifications locales

```sh
node --test --test-isolation=none tests/rbfa-sync.test.mjs tests/rbfa-cron.test.mjs tests/rbfa-contracts.test.mjs tests/rbfa-display.test.mjs
node --test --test-isolation=none tests/rbfa-refresh-db.test.mjs
```

Le deuxième test exige l’image PostgreSQL déjà locale (aucun pull), crée un conteneur
jetable sans réseau puis le supprime. Données fictives uniquement. Ni ces tests ni le
build ne déclenchent une synchronisation réelle.
