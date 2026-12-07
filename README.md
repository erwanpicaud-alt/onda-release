# onda-release
Versions d'ONDA (APK)

## stations.json

Adresses des radios de départ d'ONDA. L'app relit ce fichier au plus une fois par semaine et ne reprend
que les flux (`streams`) des stations qu'elle connaît déjà. Pour corriger une adresse : modifier le flux
de la station, mettre à jour `lastChecked` et `updated`, puis enregistrer. Un fichier mal formé est ignoré.
