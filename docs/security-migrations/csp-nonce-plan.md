# CSP : plan de sortie de `'unsafe-inline'` (nonce ou hachages)

## Situation (Next 14, sans nonce)

`script-src` garde `'unsafe-inline'` (src/middleware.ts, `cspDirectives`) car l'application émet des scripts en ligne
que seul un nonce ou un hachage peut autoriser :

- le flux RSC et le bootstrap de Next (`self.__next_f.push(...)`), générés à chaque rendu ;
- les attributs `onload` ajoutés par Critters (`scripts/inline-critical-css.mjs`) ;
- les balises HTML personnalisées de Google Tag Manager.

Next 14 n'applique pas de nonce de façon fiable (avis GHSA-ffhc-5mcf-pf4q), d'où ce compromis. Mesures
compensatoires déjà en place : `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`
(sauf cadre de l'assistant), sources de script nommées, `connect-src` limité aux destinations utilisées,
`'unsafe-eval'` retiré en production (remplacé par `'wasm-unsafe-eval'` pour le lecteur de QR).

## Plan avec Next 15

1. **Passer en Report-Only d'abord** : poser `Content-Security-Policy-Report-Only` avec le nonce, collecter les
   violations (point d'entrée `report-to` ou Sentry) sur une semaine, corriger, puis basculer.
2. **Nonce par requête dans le middleware** : générer `crypto.randomUUID()` encodé en base64, l'écrire dans
   l'en-tête de requête `x-nonce` et dans `script-src 'nonce-<valeur>' 'strict-dynamic'` (retirer `'unsafe-inline'`
   et les hôtes de script devenus inutiles : `strict-dynamic` laisse un script autorisé en charger d'autres).
   Next 15 lit ce nonce dans la CSP de la requête et le pose sur ses scripts.
3. **Critters** : remplacer les `onload` en ligne par une feuille de style `rel="stylesheet"` normale ou un script
   externe, sinon les garder via un hachage `'sha256-...'` (statique, donc stable).
4. **GTM / GA** : charger gtag/GTM avec le nonce de la page ; abandonner les balises « HTML personnalisé » et les
   variables « JavaScript personnalisé » (elles exigent `'unsafe-inline'` / `'unsafe-eval'`).
5. **Style** : `style-src 'unsafe-inline'` peut rester (risque nettement plus faible) ; le retirer est un chantier
   distinct.

## Impact sur le cache

Un nonce par requête rend le HTML différent à chaque réponse :

- le rendu statique (ISR, pages `force-static`) et le cache de pages de Next ne peuvent plus servir un HTML
  partagé : toutes les pages concernées deviennent dynamiques (coût CPU et latence plus élevés, plus de `s-maxage`
  utile côté Cloudflare sur les pages vitrine) ;
- le middleware s'exécute déjà sur ces pages ; son coût passe d'un en-tête constant à une génération d'aléa et à
  la construction de la politique à chaque requête (négligeable devant le rendu).

Alternative sans perte de cache : **hachages** (`'sha256-...'`) pour les scripts en ligne statiques, calculés au
build. Réaliste pour Critters et le bootstrap de thème ; pas pour le flux RSC (contenu variable), qui impose le nonce.
Choix recommandé : nonce sur l'espace institut et l'administration (déjà dynamiques, authentifiés), hachages ou
politique actuelle sur la vitrine tant que le cache de pages compte pour le référencement.
