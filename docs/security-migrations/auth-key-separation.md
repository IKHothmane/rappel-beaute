# Séparation des clés d'authentification : `AUTH_KEY_SEPARATION` (A-8)

Le défaut n'est PAS modifié : la variable est inactive tant qu'elle ne vaut pas `on`.

## Ce que la variable change
- Inactive : les jetons de session sont signés en HS256 avec `SESSION_SECRET` brut (claims `iss`, `aud`, `typ` présents,
  pas d'en-tête `kid`). `SESSION_SECRET` sert aussi de matière première à d'autres HMAC (clés de limite de débit, etc.).
- Active (`on`) : les jetons de session sont signés avec une clé dérivée par HKDF-SHA256 (usage `session`, en-tête
  `kid: rb1:session`) ; le chiffrement v2 des jetons Google est émis. La lecture accepte TOUJOURS les deux formes.

## Journal de démarrage
Quand la variable est inactive en production, un avertissement unique est écrit (aucune valeur) : « AUTH_KEY_SEPARATION
inactive : ... ». Il est émis à la première émission de jeton de session par processus
(`logAuthKeySeparationStatus` dans `src/lib/auth/crypto.ts`) ; `src/instrumentation.ts` peut l'appeler dès le démarrage.

## Bascule (jamais en une étape)
1. Déployer la version qui lit les deux formes sur TOUTES les instances (vérifier qu'aucune ancienne instance, ni le
   middleware, ne tourne encore : une ancienne version ne sait pas vérifier un jeton à clé dérivée).
2. Passer `AUTH_KEY_SEPARATION=on` (Railway), redéployer. Les sessions existantes (clé historique) restent valables.
3. Surveiller 24 h : taux de 401 sur `/api/auth/session`, erreurs `SESSION_REVOKED` inattendues.
4. Après 30 jours (durée maximale d'une session d'institut), passer `AUTH_ACCEPT_LEGACY_SESSION_KEY=false` : les jetons
   à clé brute sont refusés.

## Retour arrière
Repasser `AUTH_KEY_SEPARATION` à vide ou `off` et redéployer. Les jetons à clé dérivée déjà émis restent lisibles par
cette version (lecture toujours active) ; ne retirer le code de lecture dérivée qu'après leur expiration.

## Variable liée : table `SessionRevocation`
En production publique, si la table `SessionRevocation` (migration 20261120100000) est absente, les sessions sont
refusées (échec fermé, erreur journalisée une fois). `SESSION_REVOCATION_FAIL_OPEN=true` rétablit temporairement
l'ancien comportement, le temps d'appliquer la migration.
