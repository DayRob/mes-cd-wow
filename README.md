# Mes CD WoW (WoW Forever)

**👉 Ouvrir l’appli : https://dayrob.github.io/mes-cd-wow/**

Sur Android : ouvre ce lien dans Chrome, menu ⋮, puis « Installer l’application ». Sur iPhone : Safari, Partager, « Sur l’écran d’accueil ».

Appli web installable sur téléphone (iPhone et Android) avec deux onglets :

- **Mes actifs** : ce que rapportent tes étoffes lunaires, sels raffinés et barres d’arcanite si tu vends tout au prix du marché, et la courbe de prix de l’hôtel des ventes (prix le plus bas, prix du marché, quantité en vente), objet par objet.
- **Mes CD** : les cooldowns de tes persos, avec une notification sur le téléphone quand l’un d’eux est prêt.

Prix : API publique et gratuite d’[Umbral Market](https://umbralmarket.com/forever/developers), relevée par Blizzard environ toutes les heures. Condition d’usage : afficher « Data by Umbral Market » avec un lien, ce que fait l’appli.

## Comment ça marche

- `public/` : l’appli (HTML, CSS, JS sans framework), son service worker et son manifeste. Persos, CD et quantités sont gardés sur le téléphone.
- `src/worker.ts` : un Worker Cloudflare qui sert l’appli, garde la liste des CD de chaque téléphone qui a activé les notifications (KV) et, chaque minute, envoie une notification Web Push pour les CD devenus prêts.

## Version en ligne (GitHub Pages)

À chaque envoi sur `main`, `.github/workflows/pages.yml` publie le dossier `public/` sur GitHub Pages. Cette version n’a pas de serveur de notifications : la cloche à côté d’un CD l’ajoute au calendrier du téléphone, qui sonne quand il est prêt.

## Lancer en local

```bash
npm install
npm run vapid > .dev.vars
npm run dev
```

Puis ouvrir http://localhost:8787.

## Mettre en ligne (Cloudflare, offre gratuite)

```bash
npx wrangler login
npx wrangler kv namespace create DATA
```

Recopier l’`id` affiché dans `wrangler.jsonc`, à la place de `REPLACE_WITH_KV_ID`. Ensuite :

```bash
npm run vapid
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npm run deploy
```

Mettre l’adresse obtenue (https://wow-cd-tracker.<compte>.workers.dev) dans `VAPID_SUBJECT` de `wrangler.jsonc` et redéployer. Ne jamais changer les clés VAPID après coup : les téléphones déjà abonnés ne recevraient plus rien.

## Installer sur le téléphone

- **iPhone** (iOS 16.4 ou plus) : ouvrir l’adresse dans Safari, bouton Partager, « Sur l’écran d’accueil ». Ouvrir l’appli depuis l’icône, puis Mes CD › Réglages › Activer les notifications.
- **Android** : ouvrir l’adresse dans Chrome, menu ⋮, « Installer l’application ». Puis activer les notifications de la même façon.

## Vérifier

```bash
npm run check
```

Contrôle les types du Worker, la syntaxe de l’appli, et chiffre puis déchiffre une notification de test avec les clés de `.dev.vars`.
