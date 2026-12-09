# Garage — produits d'esthétique auto

Inventaire partagé pour la famille et les amis : produits, achats avec cote (1 à 5 étoiles), dilutions, utilisations. Téléphone et ordi. Pas de code d'accès : chaque personne choisit son prénom à la première ouverture, et l'appareil s'en souvient.

## Fonctionnement

- **Catalogue commun** : tout le monde voit les mêmes produits, les dilutions et les avis de chacun.
- **Inventaire personnel** : chacun a ses quantités, son seuil « à racheter » et l'emplacement dans son garage.
- **J'ai acheté** : ajoute la quantité (contenants × format) à mon inventaire et enregistre la cote, le prix et l'avis.
- **J'ai utilisé** : calcule le produit à partir de la dilution et du mélange préparé, puis le retire de mon inventaire.
- **Dilution** : calculateur 1:X (produit + eau) avec les ratios enregistrés sur chaque produit.
- **Activité** : les dernières actions de tout le monde.
- Retirer un achat ou une utilisation corrige l'inventaire. Un produit archivé peut être remis. Chaque modification est conservée dans `events`.
- Deux personnes qui modifient la même fiche en même temps : la deuxième reçoit un refus (HTTP 409) au lieu d'écraser la première.

## Technique

Node 22+ et Express 5, interface HTML/CSS/JS sans framework dans `public/`. PostgreSQL (Supabase), dans le schéma privé `esthetique` créé automatiquement au premier appel. Déploiement sur Vercel : `server.js` exporte l'application, `public/` est servi tel quel.

| Variable | Valeur |
| --- | --- |
| `DATABASE_URL` | Adresse du pooler Supabase, mode transaction, port 6543 |
| `APP_DB_SCHEMA` | `esthetique` (facultatif) |

Garder le schéma `esthetique` hors des schémas exposés par la Data API de Supabase. L'appli s'y connecte seulement par le serveur.

## Essai local

```bash
npm install
npm start          # base PGlite locale dans .local-db, sans PostgreSQL
npm test           # tests de l'API avec une base PGlite en mémoire
```

Ouvrir http://localhost:3000.

## Accès

Toute personne qui a le lien peut consulter et modifier. Le site n'est pas indexé par les moteurs de recherche (`noindex`). Rien n'est supprimé définitivement depuis l'appli.
