# Humane Gang : consignes pour Claude

Site humane-gang.com d'Ethan. Dépôt GitHub `Domursan/humane-gang`, publié sur GitHub Pages (on y reste). Back-end Supabase, projet `zqbdzokyhgavgmqgiwuw`. Plans détaillés : `PLAN-DU-SITE.md`, `PLAN-DU-DEPOT.md`, `docs/`.

## Langue et échanges
- Toujours répondre en français, y compris les points d'avancement et les rapports.
- Après un travail autonome (plusieurs tâches, nuit, agents), écrire un rapport de tout ce qui a été fait.
- Visuels à faire valider : des maquettes interactives (artefacts), pas des captures. Méthode validée : capturer les vrais écrans locaux, les figer, puis ajouter des surcouches de démonstration. Ne jamais redessiner un écran de zéro.
- Si Ethan demande des points d'avancement réguliers, les envoyer à l'heure, une barre de progression par agent.

## Git
- Commits uniquement au nom de Domursan, sans aucune ligne d'attribution IA ni « Co-Authored-By » :
  `git -c user.name=Domursan -c user.email=domursan1@gmail.com commit`
- Pousser sur `main`.
- Avec des agents qui travaillent en parallèle : ne committer que les fichiers terminés (`git add` des chemins précis), ne jamais utiliser `git stash`, `git reset` ni `git checkout` sur leurs fichiers. Si `origin/main` a avancé, `git fetch` puis `git merge origin/main` (pas de rebase avec des fichiers en cours).

## Site
- À chaque modification JS ou CSS, incrémenter `CACHE_VERSION` dans `site/sw.js`.
- Aucune référence au RP (jeu de rôle) sur le site.
- Sons des jeux : module partagé `site/assets/commun/sons-jeux.js` (`jouerSonJeu(jeu, n)`), qui suit la préférence « Sons des jeux ».
- Contrôles avant de committer : `node --check` sur les fichiers modifiés, `tests/controles` (check-js, check-echappement), et les parcours ou bancs du jeu touché dans `tests/`.

## SQL / Supabase
- Ne jamais écrire le mot « delete » en toutes lettres dans le SQL.
- Les migrations passent par `supabase/migrations/NNN_nom.sql` (numéro suivant le plus grand existant), puis une ligne ajoutée dans `supabase/appliquer.txt` : le workflow « Appliquer du SQL » les applique au push.
- Migrations rejouables (idempotentes).

## Agents
- Répartir le travail sur des sous-agents Haiku, jusqu'à 10 en même temps. Leur donner un brief précis et les fichiers dont ils sont responsables.

## Hors périmètre
- Le chantier « demandes / regroupement » n'est pas à faire.
