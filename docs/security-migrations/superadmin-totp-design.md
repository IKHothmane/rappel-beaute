# Conception : second facteur TOTP pour les SUPER_ADMIN (A-7)

Statut : conception seulement, rien n'est implémenté. Le parcours de connexion des instituts reste sans OTP ni 2FA.
Décision requise du propriétaire du produit avant tout développement.

## Périmètre
Comptes `PlatformUser` (rôle SUPER_ADMIN) uniquement, via `/api/auth/platform/login` et `/api/auth/login` (qui accepte
aussi un compte plateforme). Aucun changement pour les comptes d'institut.

## Principe
- TOTP RFC 6238 (SHA-1, 6 chiffres, 30 s, fenêtre de tolérance de +/- 1 pas), secret de 160 bits.
- Secret chiffré au repos avec `src/lib/crypto/secrets.ts` (AES-256-GCM, clé dédiée par usage) ; jamais journalisé.
- 10 codes de secours à usage unique, stockés hachés (SHA-256 d'un jeton de 128 bits), affichés une fois.
- Anti-rejeu : le dernier pas accepté (`totpLastStep`) est mémorisé ; un code déjà consommé est refusé.

## Données (migration additive, nullable)
`PlatformUser` : `totpSecretEnc`, `totpEnabledAt`, `totpLastStep`. Table `PlatformRecoveryCode` (userId, codeHash, usedAt).

## Parcours
1. Enrôlement (session plateforme récente, mot de passe redemandé) : génération du secret, QR `otpauth://`, confirmation
   par un premier code valide, puis activation et affichage des codes de secours. Audit `TOTP_ENABLED`.
2. Connexion : mot de passe valide -> si `totpEnabledAt`, réponse `{ step: "totp" }` avec un jeton d'étape signé
   (usage `login-2fa`, 5 min, lié à l'identifiant du compte, aucun cookie de session émis). Le second appel envoie jeton
   d'étape + code ; la session n'est émise qu'après vérification.
3. Limites : mêmes dimensions que la connexion (IP, compte) plus un plafond par jeton d'étape (5 essais).
4. Réinitialisation : par un autre SUPER_ADMIN seulement (audit), jamais par e-mail seul.

## Déploiement progressif
Enrôlement facultatif d'abord, puis variable `PLATFORM_TOTP_REQUIRED=on` quand tous les SUPER_ADMIN sont enrôlés.
Retour arrière : repasser la variable à off ; les secrets restent en base.

## Tests à prévoir
Code valide / invalide / rejoué, fenêtre de dérive, code de secours à usage unique, jeton d'étape expiré ou d'un autre
compte, limites de débit, absence de session avant le second facteur, compte sans TOTP inchangé.
