# Migrations de sécurité préparées (NON appliquées)

Ces scripts ne sont **pas** dans `prisma/migrations/` : `prisma migrate deploy` s'exécute à chaque déploiement
Railway et les appliquerait sans revue. Ils n'ont été exécutés que sur une copie jetable de la base de test locale
(PostgreSQL embarqué sur 127.0.0.1), jamais sur staging ni sur la production.

| Dossier | Constat | Contenu |
| --- | --- | --- |
| `d11-journal-immutability/` | D-11 : les rôles applicatifs peuvent réécrire ou effacer les journaux | `migration.sql`, `migration-auditlog-delete.sql`, `rollback.sql` |
| `d13-composite-foreign-keys/` | D-13 : 85 clés étrangères simples, aucune garde d'institut dans la base | `detect-cross-org.sql`, `migration.sql`, `rollback.sql` |

Le dossier `docs/rls-r4/` reste la note d'analyse d'origine. Le dossier `d13-composite-foreign-keys/` en reprend les trois
scripts avec une correction du retour arrière (voir plus bas) et c'est celui qui est testé.

## Ordre d'application

1. **Sauvegarde** de la base visée (`npm run ops:backup`), copiée hors du projet Railway.
2. **Copie de la production** : restaurer cette sauvegarde dans une base jetable
   (`ALLOW_REMOTE_RESTORE=1` seulement pour une base distante de test), puis rejouer `scripts/ops/rls-restore-grants.ts`.
   Ne jamais lancer ces scripts d'abord sur la production.
3. **D-13, détection** (lecture seule) : `psql -f d13-composite-foreign-keys/detect-cross-org.sql`.
   Attendu : 0 sur toutes les lignes. Une valeur non nulle se traite avant d'aller plus loin, sans suppression de donnée
   (procédure dans `docs/rls-r4/README.md`, section « Traiter les données incompatibles »).
4. **D-11 partie A** : `d11-journal-immutability/migration.sql` (catalogue seulement, verrou de quelques millisecondes).
5. **D-13** : `d13-composite-foreign-keys/migration.sql` en trois temps : partie A (index `CONCURRENTLY`, hors transaction,
   donc déclaration par déclaration si `psql -f` n'est pas utilisable), partie B (verrou court, `lock_timeout` à 5 s),
   partie C (`VALIDATE`, n'empêche pas les écritures), puis retrait des anciennes clés. Prérequis : PostgreSQL 15 ou plus
   (`ON DELETE SET NULL (colonne)`).
6. **D-11 partie B** (`migration-auditlog-delete.sql`) : seulement après avoir retiré du code la suppression de
   `AuditLog` de `src/lib/loyalty/join-qr.ts` (rattrapage d'une carte non créée, silencieux : sans ce retrait le consentement
   resterait journalisé sans fiche).
7. Dans le même changement que chaque migration appliquée : mettre à jour `prisma/schema.prisma` (D-13 :
   `@@unique([id, organizationId])` et relations composites) et `scripts/ops/rls-restore-grants.ts` (voir ci-dessous).

## D-11 : ce que fait la migration

`REVOKE UPDATE` sur `AuditLog`, `REVOKE UPDATE, DELETE` sur `GiftCardTransaction`, `CashRegisterTransaction` et
`InventoryMovement`, pour les quatre rôles (`rappel_app`, `rappel_platform`, `rappel_public`, `rappel_job`). `INSERT` et
`SELECT` restent. La suppression d'un institut par le rôle plateforme traverse ces tables par cascade : les actions
référentielles s'exécutent avec les droits du propriétaire de la table (vérifié par le test).

Prérequis vérifié par recherche dans `src/` (à refaire avant application) :

```
rg -n "(UPDATE|DELETE FROM)\s+\"(AuditLog|GiftCardTransaction|CashRegisterTransaction|InventoryMovement)\"" src scripts
```

Résultat au moment de l'écriture : un seul accès, `DELETE FROM "AuditLog"` dans `join-qr.ts` (d'où la partie B).
`LoyaltyTransaction` est volontairement hors périmètre : la fusion de clientes (`src/lib/loyalty/merge.ts`) la met à jour.

**Piège** : le GRANT large de `scripts/ops/rls-restore-grants.ts` (rétablissement après restauration) redonne
UPDATE/DELETE sur toutes les tables. Une fois D-11 appliquée, ajouter dans `REVOKE_RULES` de ce script une règle
`{ tables: ["GiftCardTransaction", "CashRegisterTransaction", "InventoryMovement"], revoke: "UPDATE, DELETE", from: [4 rôles] }`
et `{ tables: ["AuditLog"], revoke: "UPDATE", from: [4 rôles] }` (puis `DELETE` après la partie B). Sans cette règle,
`verify()` ne détecte pas l'écart. Elle n'est pas ajoutée maintenant : elle ferait échouer `verify()` sur une base où D-11
n'est pas encore appliquée.

Variante non retenue : un déclencheur `BEFORE UPDATE OR DELETE` qui lève une exception bloquerait aussi les cascades
d'institut ; il faudrait l'écarter pour le propriétaire. Le REVOKE est plus simple et ne cache aucune logique.

## D-13 : différence avec `docs/rls-r4/`

Depuis la note d'origine, la migration `20261113001000_tenant_reference_integrity` a créé les index uniques
`Customer_id_organizationId_key` et `Supplier_id_organizationId_key` et trois clés composites `NOT VALID`
(`Expense_supplier_tenant_fkey`, `GiftCard_buyer_tenant_fkey`, `GiftCard_beneficiary_tenant_fkey`). Le retour arrière
d'origine supprimait ces deux contraintes d'unicité et échouait (« other objects depend on it »). Le `rollback.sql` de
ce dossier les conserve. Ces trois clés `NOT VALID` existantes ne sont pas validées par la migration (hors périmètre) : à
traiter séparément après contrôle de leurs données.

## Test sur base jetable

Automatisé : `tests/security/finance-security-migrations.test.ts` (copie `CREATE DATABASE ... TEMPLATE` de la base de test
locale, supprimée à la fin). Commande :

```
source <script d'environnement de test local>
npx vitest run tests/security/finance-security-migrations.test.ts
```

Ce que le test vérifie : D-11 (droits avant/après sur 4 tables x 4 rôles, erreur 42501 sur une vraie écriture,
suppression d'institut par cascade, idempotence, retour arrière identique à l'état d'origine) ; D-13 (détection à 0 sur
base saine, 1 avec une référence croisée injectée, migration complète sans nouvelle clé `NOT VALID`, référence croisée
refusée même pour le propriétaire (23503), retour arrière à l'état initial du nombre de clés étrangères).

Limite : base de test presque vide. La durée de `VALIDATE` et des index sur le volume de production n'est pas mesurée :
la mesurer à l'étape 2 sur la copie de la production avant de choisir la plage horaire.
