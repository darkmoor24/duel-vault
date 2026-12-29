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
  - `"coleccion"` (por defecto): trae a cada mazo las copias que ya están en
    tu colección; las que no tengas quedan como faltantes, sin inventar copias.
  - `"registrar"`: usa primero las de tu colección y registra como nuevas
    solo las faltantes, ya puestas en el mazo.
  - `"ninguna"`: importa solo la lista, sin mover ni crear copias físicas.
- Las cartas se buscan por nombre o alias; si una no existe en tu colección,
  se registra sin copias físicas.
- También se aceptan claves en inglés (`name`, `quantity`, `mainDeck`,
  `extraDeck`, `sideDeck`, `decks`) y un solo mazo sin envolver en `mazos`.
