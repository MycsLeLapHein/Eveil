# Éveil

Réveil intelligent et suivi du sommeil inspiré d’Alarmy, conçu dans une interface épurée (Clair, Sombre et Système) disponible en version web, en fichier `.html` autonome et en application Android `.apk`.

## Fonctionnalités

- **Alarmes récurrentes et ponctuelles** : sélection des jours de la semaine, rappel (snooze) avec limite configurable, volume progressif (crescendo) et alarme rapide `+1 min`.
- **Ajout rapide en série** : création en une fois d’une suite d’alarmes espacées (jusqu’à 100).
- **Défis de réveil** : « Aucun » (simple appui), calcul mental, mémoire visuelle, secousses actives (accéléromètre ou rythme manuel), recopie lucide (sans copier-coller) et point de passage caméra/code.
- **Protection des réveils** : pour empêcher de couper une alarme sur un coup de fatigue, toute modification ou suppression d’une alarme qui sonne dans moins de 12 h demande un **code PIN (2 à 6 chiffres)**, à créer dans les Options (changer le PIN demande l’ancien). Au-delà de 12 h, la modification est libre. Un **verrou de chaîne** réglable (30 min par défaut) bloque aussi les changements juste après une sonnerie, et le PIN reste exigé pendant un rappel (snooze).
- **Vérification de réveil** : contrôle automatique après l’arrêt d’une alarme (délai configurable) avec compte à rebours de 60 secondes avant redéclenchement.
- **Mode de suivi du sommeil** : chronométrage nocturne, ambiances d’endormissement minutées, détection locale optionnelle des pics sonores, graphique sur 7 nuits et journal des réveils.
- **15 sonneries synthétisées localement + « Aléatoire »** : utilisables hors ligne, routées sur le canal système **Alarme (`USAGE_ALARM`)** dans la version Android. « Aléatoire » en tire une différente à chaque déclenchement.
- **Fiabilité sur Android** : les alarmes sont programmées côté natif (alarmes exactes) ; un réveil récurrent est automatiquement reprogrammé après chaque sonnerie et au redémarrage du téléphone.
- **Vibration montre connectée** : relais d’impulsions toutes les 12 secondes vers les montres **Amazfit (Zepp)**, Garmin, Samsung Galaxy Watch, Xiaomi Mi Fitness, Fitbit et Wear OS (il suffit d’activer Éveil dans les notifications d’applications de votre montre).
- **Apparence adaptative** : choix **Clair**, **Sombre** ou **Système** (suivi automatique du thème de l’appareil et couleur dynamique Material You sur Android 12+).

## Installer l’application Android

Le projet natif Android (`/android`) est compilé par le workflow GitHub Actions `.github/workflows/build-apk.yml` à chaque envoi sur `main`. Il publie l’APK dans la release **`latest`** (`eveil-latest.apk` et `version.json`).

1. Ouvrez la page **Releases** du dépôt et téléchargez `eveil-latest.apk` depuis la release `latest`.
2. Installez-le sur votre téléphone Android (8.0 ou plus ; autorisez l’installation depuis cette source).
3. Au premier lancement, accordez les autorisations proposées (affichage au-dessus des autres applications, alarmes exactes et batterie sans restriction).

**Mises à jour automatiques** : l’application vérifie la release `latest` et propose d’installer la nouvelle version directement depuis ses Options, sans repasser par GitHub.

> L’APK est une version *debug* signée avec une clé de débogage publique : adaptée à un usage personnel, pas à une distribution sur un store.

## Lancer la version web localement

```bash
npm install --legacy-peer-deps
npm run dev
```

Pour générer une build de production :

```bash
npm run build
```
