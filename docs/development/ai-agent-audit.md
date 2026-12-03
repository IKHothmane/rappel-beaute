# Audit des agents IA de Rappel Beauty

Le projet conserve dix rôles `rb-*` définis dans `.agents/roles.json`, générés pour Claude Code, Cursor et Codex par `scripts/dev/sync-agent-setup.py`. `AGENTS.md` porte la politique commune, `.agents/tooling.json` les skills, les sources épinglées, les MCP et leur politique. Les tâches simples se traitent directement, la délégation reste ciblée avec deux sous-agents simultanés au plus.

## Sources GitHub épinglées

| Source | Révision | Usage et licence |
| --- | --- | --- |
| [VoltAgent](https://github.com/VoltAgent/awesome-claude-code-subagents/tree/ed74d115b7fb7026a22a4f816a8e3250f425e3b4) | `ed74d115` | MIT. Frontend, backend, QA, sécurité, relecture. |
| [wshobson](https://github.com/wshobson/agents/tree/e66c24f24d475dff3d34cc3042038b4003ced44e) | `e66c24f2` | MIT. Architecture, base de données, performance, DevOps, documentation. |
| [Supabase](https://github.com/supabase/agent-skills/tree/c9be0e931b7930f7d02126d04774d904c381e7d7/skills/supabase-postgres-best-practices) | `c9be0e93` | MIT. Références PostgreSQL réécrites, sans dépendance au service Supabase. |
| [Vercel Agent Skills](https://github.com/vercel-labs/agent-skills/tree/1a2c79d4e6c4a2283dc2c614b6538cbe1ed5ca62) | `1a2c79d4` | MIT. React Best Practices. |
| [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/tree/434b7f91364665f2f733b310ec54809bf8f37937) | `434b7f91` | MIT. Règles copiées localement à cette révision. |
| [OpenAI](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431) | `49f948fa` | Apache-2.0. Playwright, sécurité, CI, commentaires de PR, Sentry CLI. |
| [Railway](https://github.com/railwayapp/railway-skills/tree/526e95524e964ed326689cbac4464d97a58ab81c) | `526e9552` | MIT. Références amont conservées, `SKILL.md` local en lecture seule. |
| [Prisma](https://github.com/prisma/skills/tree/a6f192959cf43b08aa330fe1ffca090267215812) | `a6f19295` | MIT. CLI, client, provisioning soumis à autorisation. |
| [Sentry](https://github.com/getsentry/sentry-for-ai/tree/c198c986a526c7f4f35d11bf79a5f7b036c122ad) | `c198c986` | MIT au niveau du dépôt, Apache-2.0 dans les deux skills conservés. |

Les neuf révisions (40 caractères) ont été confirmées sur GitHub (`gh api`). Aucun plugin, script amont ni fournisseur IA n'a été installé.

## Agents, modèles et skills

- **Modèles.** Claude Code : `rb-docs` s'exécute sur `haiku` (alias valide selon la documentation Claude Code). Les neuf autres rôles, dont `rb-devops`, héritent du modèle de la session, afin que les opérations Railway et CI sensibles ne tournent pas sur un modèle réduit. Cursor n'accepte que `inherit` ou un identifiant de modèle précis : l'ancien `model: fast` n'était pas documenté, il a été retiré. Codex n'a aucun `model` forcé. Aucun nom de modèle propre à un compte n'est écrit dans le dépôt.
- **Skills par domaine.** Chaque rôle nomme ses skills dans son corps (« Domain skills, only when the task matches: read `.agents/skills/<name>/SKILL.md` for … »). C'est un chemin de lecture, pas un chargement automatique : les rôles en lecture seule de Claude Code n'ont que Read, Glob et Grep et ne peuvent pas appeler l'outil Skill, et le champ `skills` de Claude Code injecterait le contenu complet à chaque lancement. `check-agent-setup.py` vérifie que chacun des 15 skills a au moins un propriétaire, que la mention figure dans les trois clients et que chaque lien relatif des `SKILL.md` existe.

| Rôle | Skills |
| --- | --- |
| frontend | react-best-practices, web-design-guidelines |
| backend | prisma-client-api, security-best-practices |
| database | postgresql-best-practices, prisma-cli, prisma-client-api, prisma-postgres-setup |
| qa | playwright |
| security | security-best-practices, security-threat-model |
| reviewer | security-best-practices, gh-address-comments |
| performance | react-best-practices, postgresql-best-practices |
| devops | use-railway, gh-fix-ci, sentry, sentry-fix-issues, sentry-nextjs-sdk |
| architect, docs | aucun |

## Fidélité des skills raccourcis

Comparaison de chaque skill avec sa source à la révision épinglée (`diff` hors fins de ligne, listes de fichiers, hachages des références Railway).

| Skill | Constat | Correction |
| --- | --- | --- |
| use-railway | 7 470 tokens amont, 860 maintenant. Les 17 `references/` étaient orphelines. | Modèle de ressources, choix MCP/CLI/API, priorité des identifiants d'URL, relecture après écriture, jamais « déployé » sans SUCCESS, commandes réservées à l'utilisateur, index des références. Références et scripts identiques à l'amont. |
| web-design-guidelines | Règles récupérées dynamiquement depuis `main`, non épinglées. | Copie locale épinglée dans `references/guidelines.md`, format `file:line`, rappel du `zoom: 0.8`. |
| postgresql-best-practices | Liens GitHub distants sans copie locale. | Cinq références locales réécrites : index et plans, RLS et contexte tenant, pool `pg`, verrous et migrations, pagination et N+1. Aucun `auth.uid()`, PostgREST ni supabase-js. |
| prisma-cli, sentry-fix-issues, sentry-nextjs-sdk | Liens relatifs vers des skills ou pages absents. | Remplacés par des URL épinglées ou du texte. |
| prisma-postgres-setup | Identique à l'amont, plus une garde d'autorisation locale. | Aucune. |
| Les huit autres | Identiques à l'amont. | Aucune. |

Pertes jugées légitimes : inscription et connexion Railway, installation de CLI ou d'outils, cloud agents, récupération non épinglée depuis `main`, une trentaine de règles PostgreSQL hors des cinq thèmes (JSONB, texte intégral, partitionnement, privilèges). Non vérifié : le contenu des références Prisma, Sentry, Playwright et sécurité n'a été comparé que par présence de fichier ; les exemples SQL des références PostgreSQL n'ont pas été exécutés.

## Skill React du profil

`~/.claude/skills/react-best-practices` n'est pas supprimé : `we-yan--main` et `mirotech-store-logo-update` (React avec Vite, sans skill propre) peuvent en avoir besoin. Une copie est dans `~/.claude/backups/global-agents-20261203/skills/`.

Isolation par projet, appliquée : `.claude/settings.json` contient `skillOverrides: {"react-best-practices": "off"}`. Le skill reste visible dans les autres projets et disparaît ici, où `vercel-react-best-practices` le remplace. Pour retirer un jour le skill global, copier la sauvegarde dans `.claude/skills/react-best-practices` de chaque projet Vite concerné.

## Agents globaux

Les dix `dev-*` ont été retirés de `~/.claude/agents/` (sauvegarde vérifiée fichier par fichier dans `~/.claude/backups/global-agents-20261203/`, avec l'ancien `CLAUDE.md`). Le `CLAUDE.md` global n'impose plus de délégation ni d'agents globaux. Pour restaurer : recopier `agents/` et `CLAUDE.md` depuis la sauvegarde. Les hooks, le plugin TokenEconomizer et `settings.json` du profil sont intacts (dernière modification le 28 novembre). RTK reste manuel, ses hooks restent désactivés.

## MCP

### Politique du projet (`mcpPolicy`)

| Catégorie | Serveurs | Effet |
| --- | --- | --- |
| Toujours actifs | GitHub, Railway, Context7, Playwright | Aucun changement. |
| À la demande | Chrome DevTools, Prisma, Sentry, OpenAI Developer Docs, Figma, 21st | Désactivés par défaut pour Claude Code, réactivables par `/mcp`. Désactivés dans Codex (`enabled = false`). |
| Désactivés pour le projet | Memory, Sequential Thinking, Supabase, Linear, Notion, Stripe, Firecrawl | Aucune occurrence dans `src`, `prisma`, `scripts`, `.github` ni `package.json` (les « linear » du code sont du CSS). |

Les définitions restent dans `.mcp.json`, aucune authentification n'est supprimée. `check-agent-setup.py` vérifie que tous les serveurs de `.mcp.json` sont classés, que `disabledMcpjsonServers` correspond à la politique et que Codex est cohérent. L'effet dans Claude Code se contrôle dans `/mcp` d'une session de confiance ; `claude mcp list` n'a pas été exécuté.

### Quelle instance Railway est utilisée

Claude Code connecte un serveur défini plusieurs fois une seule fois, avec la priorité local, projet, utilisateur, puis plugins et connecteurs claude.ai (documentation Claude Code). Le `railway` du projet (`.mcp.json`, lanceur `scripts/dev/mcp-server.mjs`) l'emporte sur celui du profil (`railway mcp`), et aucune entrée locale n'existe pour ce projet dans `~/.claude.json`. Le lanceur exige la version 5.74.0 de `@railway/cli`, qui est celle installée globalement (5.74.0). Les processus en cours montrent des lanceurs du projet, chacun avec son `railway.js mcp`, et aucun `railway mcp` lancé directement. Instance effective : celle du projet, épinglée à 5.74.0. Dans Cursor, le serveur global `railway mcp` n'est pas épinglé ; la priorité projet sur global est documentée pour le SDK, mais je ne l'ai pas vérifiée dans l'interface.

### Cursor : 25 serveurs globaux et 7 du projet

Doublons global/projet (6) : GitHub et Sentry sont identiques ; Context7, Playwright, Chrome DevTools et Railway diffèrent (globaux non épinglés `@latest` ou `railway mcp`, projet épinglés via le lanceur). Cursor n'a pas de réglage par projet dans `mcp.json` ; la documentation indique que le CLI lance une seule instance et qu'un onglet « Configure Scope » du détail `/mcp` choisit le scope gagnant, enregistré par projet.

À faire dans Cursor (Réglages, Tools & MCP, ou `agent mcp disable <nom>` avec le CLI) :

| Action | Serveurs globaux |
| --- | --- |
| Garder | github, railway, context7, playwright, ai-memory |
| En cas de doublon visible, garder l'entrée du projet (épinglée) pour | github, railway, context7, playwright, chrome-devtools, sentry |
| À la demande (désactiver, activer au besoin) | chrome-devtools, prisma, sentry, 21st, figma |
| Désactiver | **postgres** (`POSTGRES_CONNECTION_STRING` : accès SQL direct, potentiellement la base réelle), sqlite, filesystem, git, fetch, brave-search, memory, sequential-thinking, supabase, linear, notion, stripe, firecrawl, openseo, obscura (le Playwright du projet utilise déjà Obscura) |

Cette désactivation peut s'appliquer à tous les projets Cursor ; elle n'a pas été faite automatiquement. Les 7 serveurs du projet (GitHub, Railway, Context7, Playwright, Chrome DevTools, Sentry, OpenAI Developer Docs) restent déclarés ; Chrome DevTools, Sentry et OpenAI Developer Docs sont à la demande.

Les connecteurs claude.ai (Gmail, Drive, Sheets, Slides, Docs, OpenSEO, Indeed, LinkedIn) dépendent du compte et se règlent dans claude.ai. Obscura et ai-memory sont des serveurs du profil Claude Code, non modifiés.

## Mesures

### Texte des instructions (tokenisation locale `o200k_base`, sans appel modèle)

| Élément | Avant (dernier commit ou amont) | Après |
| --- | ---: | ---: |
| Skill use-railway, `SKILL.md` | 7 470 | 860 |
| Skill web-design-guidelines, `SKILL.md` | 268 | 156 (+ règles locales chargées à la demande) |
| Skill postgresql-best-practices | n/a | 350 (+ 5 références à la demande) |
| `AGENTS.md` | 1 392 | 1 346 |
| Dix fichiers de rôles Claude | 1 138 | 1 199 |
| Descriptions des 15 skills du projet (toujours chargées) | non mesuré | 970 |

Les rôles pèsent 61 tokens de plus qu'au dernier commit parce qu'ils nomment désormais leurs skills ; ce texte n'est chargé que lorsque le rôle tourne. La mesure précédente (488 vers 385) portait sur un autre état de départ et n'est plus reprise.

### Contexte d'une session réelle

`python scripts/dev/measure-session-tokens.py` lit les transcripts locaux et n'affiche que identifiant court, date, modèle et compteurs. Aucun contenu, aucun chemin et aucune donnée de transcript n'est imprimé.

| Session | Modèle | Première requête (tokens) |
| --- | --- | ---: |
| Référence interactive, avant les changements | claude-sonnet-5-5 | 59 189 |
| Sessions des 17 au 29 novembre | claude-sonnet-5-5 | 61 598 à 65 138 |
| Une requête non interactive après les changements (`claude -p`, un tour) | claude-sonnet-5-5 | 60 021 |

La dernière valeur n'est pas comparable à la référence. Claude Code a signalé que l'espace de travail n'était pas approuvé en mode non interactif et a ignoré les 37 permissions de `.claude/settings.json` ; la configuration du projet (désactivation MCP, skills) n'est donc pas prouvée appliquée, et le mode non interactif a un autre prompt système. Elle a coûté 0,24 USD. L'approbation de l'espace de travail dans `~/.claude.json` n'a pas été modifiée. La mesure valable reste à faire : ouvrir une nouvelle session interactive dans ce dossier, lancer le script et comparer sa première requête à 59 189 avec le même modèle. Les économies facturées ne sont pas démontrées, seule la réduction du texte l'est.

## Vérifications

- `python scripts/dev/check-agent-setup.py` : PASS (10 rôles, 15 skills, 7 MCP gérés, politique MCP, propriétaires de skills, liens relatifs).
- Trois générations successives : empreinte identique (`dadc39f59959d6b6`) sur 261 fichiers de `.claude`, `.cursor`, `.codex`, `.agents` et `CLAUDE.md`.
- `git diff --check` : code de sortie 0, aucune anomalie.
- Aucun fichier de `src/` ni de `prisma/` modifié.
- Claude Code : dans la session de validation, les rôles `rb-*` et les skills se chargeaient ; le skill `postgresql-best-practices` a résolu son adaptateur. Les rôles en lecture seule n'ont que Read, Glob et Grep. Les corps de rôles mis à jour ne sont chargés qu'à la prochaine session. Cursor : génération et champs vérifiés, invocation non testée. Codex : `skills/list` découvre les 15 skills (vérifié lors d'une passe précédente).
- Non vérifié : l'usage automatique des skills par les agents en conditions réelles, les MCP effectivement connectés après désactivation (session suivante), les menus de l'interface Cursor.

## Problèmes restants

1. Mesure de contexte interactive à faire (voir plus haut).
2. Désactivations Cursor à faire à la main ; `postgres` global est le point le plus sensible.
3. Skill React global conservé pour les projets Vite ; la décision de le retirer leur revient.
4. Les scripts de `use-railway/scripts/` ne sont pas audités et ne doivent pas être lancés sans autorisation.
5. Une hypothèse de la référence PostgreSQL sur la RLS (enveloppe `(SELECT ...)` autour de `app_current_org()`) est à tester sur une base jetable avant de s'y fier.
6. La session `claude -p` a laissé un transcript court dans les sessions du projet.

## Fichiers modifiés

Rien dans le code métier. Aucun commit, aucune poussée, aucun déploiement. Hors dépôt : `~/.claude/CLAUDE.md` modifié, `~/.claude/agents/dev-*.md` retirés, sauvegarde dans `~/.claude/backups/global-agents-20261203/`.

- Sources partagées : `.agents/roles.json`, `.agents/tooling.json`, `AGENTS.md`.
- Sorties natives régénérées : `.claude/agents`, `.cursor/agents`, `.codex/agents` (30 fichiers), `.codex/config.toml`, `.claude/settings.json`.
- Skills : `.agents/skills/` (`use-railway`, `web-design-guidelines` avec `references/guidelines.md`, `postgresql-best-practices` avec 5 références, `prisma-cli`, `prisma-postgres-setup`, `sentry-fix-issues`, `sentry-nextjs-sdk`) et adaptateurs `.claude/skills/`.
- Licences : `.agents/licenses/` (Supabase, Vercel Web Interface, VoltAgent, wshobson).
- Scripts : `scripts/dev/sync-agent-setup.py`, `check-agent-setup.py`, `configure-agent-tools.py`, nouveau `measure-session-tokens.py`.
- Rapport : `docs/development/ai-agent-audit.md`.
