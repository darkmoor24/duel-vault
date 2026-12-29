# Importar mazos con JSON

En la app: **Mis Mazos → Importar**. Pega el JSON o elige el archivo `.json`.
Se pueden importar varios mazos de una vez.

## Estructura

```json
{
  "formato": "duel-vault-deck",
  "version": 1,
  "copiasFisicas": "coleccion",
  "mazos": [
    {
      "nombre": "Mi mazo principal",
      "main": [
        { "nombre": "Ash Blossom & Joyous Spring", "cantidad": 3 },
        { "nombre": "Nibiru, the Primal Being", "cantidad": 2, "nombreEs": "Nibiru, el Ser Primitivo" }
      ],
      "extra": [
        { "nombre": "Salamangreat Raging Phoenix", "cantidad": 1 }
      ],
      "side": [
        { "nombre": "Effect Veiler", "cantidad": 3 }
      ]
    },
    {
      "nombre": "Mi segundo mazo",
      "main": [],
      "extra": [],
      "side": []
    }
  ]
}
```

## Reglas

- `nombre` de carta: nombre oficial en inglés (es la clave canónica).
  `nombreEs` es opcional y se guarda como alias en español.
- `cantidad`: 1, 2 o 3 por zona (Main, Extra y Side cuentan por separado).
- `copiasFisicas`:
  - `"coleccion"` (por defecto): registra en tu colección las copias que
    falten y las pone en el primer mazo que las necesita. Una staple
    compartida entre varios mazos existe una sola vez (el total físico es
    el máximo que pide un solo mazo) y en los demás queda ausente con su
    ubicación actual.
  - `"registrar"`: igual que `"coleccion"`.
  - `"ninguna"`: importa solo la lista, sin mover ni crear copias físicas.
- Las cartas se buscan por nombre o alias; si una no existe, se registra
  junto con sus copias físicas en tu colección.
- Reimportar el mismo JSON reusa los mazos por nombre y no duplica copias,
  así que sirve para reparar una importación anterior.
- También se aceptan claves en inglés (`name`, `quantity`, `mainDeck`,
  `extraDeck`, `sideDeck`, `decks`) y un solo mazo sin envolver en `mazos`.
