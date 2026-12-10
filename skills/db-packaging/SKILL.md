---
name: db-packaging
description: >-
  Estándares estrictos para la creación y empaquetado de scripts de base de datos
  SQL Server y Sybase (HDI Seguros). Usar siempre al crear o modificar tablas,
  índices, procedimientos almacenados (USP), funciones (FNC), carpetas de entrega
  (01_Tablas, 02_Indices, 03_Procedimientos, 04_Funciones) y archivos de evidencia
  (Showplan y Statistics).
---

# Estándar Genérico para la Creación de Paquetes de Base de Datos

Este manual concentra el conocimiento y las reglas de negocio estrictas para la generación, estructuración y validación de paquetes de base de datos para ambientes productivos y no productivos (HDI Seguros). Cualquier script o paquete generado debe ceñirse rigurosamente a este estándar.

---

## 1. Nomenclatura de Objetos

Todos los objetos de base de datos deben seguir el siguiente formato estricto:
`[Esquema].[TipoObjeto]_[BaseDatos]_[LineaNegocio]_[EntidadOAccion]_[PostfijoAccion]`

- **Esquema:** Comúnmente `dbo`, o esquemas específicos del dominio (ej. `amis`).
- **TipoObjeto:**
  - `Usp` (Procedimientos almacenados)
  - `Fnc` (Funciones)
  - `Tb` (Tablas)
  - `Vw` (Vistas)
  - `Idx` (Índices)
- **BaseDatos:** Nombre corto o mnemónico de la base de datos (ej. `Mov`, `Uno`).
- **LineaNegocio:** Prefijo del dominio de negocio (ej. `Aut`, `Vida`). **OBLIGATORIO:** siempre debe ir seguido de un guion bajo `_`.
- **PostfijoAccion:** El verbo de la acción siempre va al final.
  - `_Obt` para obtener/consultar
  - `_Ins` para insertar
  - `_Upd` para actualizar
  - `_Del` para eliminar
  - *Nunca usar verbos al inicio (ej. evitar `Obtiene...`, `Inserta...`).*

**Ejemplo correcto:** `dbo.Usp_Mov_Aut_ConfigAplicacion_Obt`

---

## 2. Estructura de Directorios y Archivos de Entrega (Release)

El paquete de cambios (Release) debe organizarse en carpetas numeradas secuencialmente, lo cual dicta el orden de ejecución en los ambientes:

### 2.1 Carpetas de Ejecución
1. `01_Tablas`
2. `02_Indices` *(Solo si son índices para tablas preexistentes. Si la tabla es nueva, el índice se crea en su mismo archivo dentro de `01_Tablas`).*
3. `03_Procedimientos`
4. `04_Funciones`

### 2.2 Nomenclatura de Archivos SQL
Los archivos físicos deben prefijarse con un número secuencial correspondiente a su orden de ejecución dentro de esa carpeta.
- **Formato:** `XX_[esquema].[NombreObjeto].sql`
- **Ejemplo:** `01_dbo.Usp_Mov_Aut_ConfigAplicacion_Obt.sql`

### 2.3 Carpetas de Evidencia (Obligatorias para Procedimientos y Funciones)
Dentro de las carpetas `03_Procedimientos/` y `04_Funciones/`, **DEBEN** existir dos subcarpetas obligatorias:
- `Showplan/`
- `Statistics/`

Los archivos guardados aquí llevarán **el mismo nombre exacto** que el `.sql`, pero con extensión `.txt`.
Ejemplo:
- Script: `03_Procedimientos/01_dbo.Usp_Mov_Aut_ConfigAplicacion_Obt.sql`
- Showplan: `03_Procedimientos/Showplan/01_dbo.Usp_Mov_Aut_ConfigAplicacion_Obt.txt`
- Statistics: `03_Procedimientos/Statistics/01_dbo.Usp_Mov_Aut_ConfigAplicacion_Obt.txt`

---

## 3. Plantilla y Estándares de Código SQL

### 3.1 Reglas de Sintaxis
1. **Palabras reservadas:** Siempre en minúsculas (`use`, `go`, `create`, `select`, `drop`, `grant`).
2. **Indentación:** Usar 2 espacios en lugar de tabuladores.
3. **Base de Datos:** El archivo debe comenzar invariablemente con `use [NombreDeLaBaseDeDatos]` seguido de un `go`.

### 3.2 Pre-Validación e Idempotencia
**Prohibido el uso de `ALTER`** para rutinas.

- **Procedimientos y Funciones:** Validar con `object_id` si existe, y si es así, hacer `drop` antes de `create`:
  ```sql
  if object_id ('dbo.Usp_Ejemplo_Obt') is not null
    drop procedure dbo.Usp_Ejemplo_Obt
  go
  ```

- **Índices:** Es costoso hacer Drop & Create continuo en producción. Validar que el índice **NO EXISTA** usando `sys.indexes` y envolver el `create` en un bloque condicional:
  ```sql
  if not exists (select 1 from sys.indexes where name = 'Idx_Ejemplo' and object_id = object_id('dbo.Tb_Ejemplo'))
  begin
    create nonclustered index Idx_Ejemplo on dbo.Tb_Ejemplo (Campo1)
  end
  go
  ```

### 3.3 Encabezado Corporativo (Obligatorio en USPs y FNCs)
Todo código programable debe incluir el siguiente bloque de comentarios después de la firma del `create procedure` o `create function`:

```sql
/*
  use [NombreBaseDatos]
  drop procedure dbo.Usp_Ejemplo_Obt
  -----------------------------------------------------------------------------------------------------------------------------------------------
  COPYRIGHT HDI SEGUROS | [Dominio/Proyecto]

  dbo.Usp_Ejemplo_Obt
  -----------------------------------------------------------------------------------------------------------------------------------------------
  Función:
  > Descripción clara de la función.
  -----------------------------------------------------------------------------------------------------------------------------------------------
  Modificaciones:
   Núm.   Fecha         SSO          Autor        Descripción
   ----   -----------   ---------    -----------  ---------------------------------------------------------------------------------------------------------
  > 001   DD Mes YYYY   [Tu_SSO]     [Usuario]    Creación.
*/
```

### 3.4 Permisos y Seguridad
Al final del script, otorgar permisos de ejecución (`grant execute` o `grant select`) al rol o usuario funcional correspondiente (ej. `blockchain`, `agente_user`):
```sql
grant execute on dbo.Usp_Ejemplo_Obt to [usuario_o_rol]
go
```
*Salvo instrucción explícita del usuario, NO incluir permisos al grupo genérico `Mantenimiento`.*

---

## 4. Archivos de Evidencia (TXTs)

El agente debe autogenerar los archivos `.txt` para las pruebas de optimización.

**Para Showplan (`Showplan/XX_...txt`):**
```sql
set showplan_all on
go
exec dbo.Usp_Ejemplo_Obt
go
set showplan_all off
go
```

**Para Statistics (`Statistics/XX_...txt`):**
```sql
set statistics io on
go
exec dbo.Usp_Ejemplo_Obt
go
set statistics io off
go
```

---

## 5. Mejores Prácticas de Rendimiento (Anti-Patrones Prohibidos)

1. **Tablas Temporales (`#Temp`):** Su uso está **ESTRICTAMENTE PROHIBIDO** para evitar estrés en `tempdb` y recompilaciones. Alternativas estandarizadas:
   - Expresiones de Tabla Comunes (CTEs) con o sin `union all`.
   - Variables de tabla o Table-Valued Parameters (TVP) enviadas desde la aplicación.
   - Funciones en línea (Inline Table-Valued Functions - iTVF) combinadas con `cross apply`.
   - Parseo directo vía `openjson` o `string_split`.
2. **Triangulación sobre Condicionales:** Evitar ramas de ejecución procedurales (`if / else`) para desviar consultas lógicas. Emplear enfoque `Set-Based` usando `left join` a vistas/tablas evaluando la pertenencia mediante `case` o subconsultas correlacionadas.
3. **Uso de Comodines en LIKE:** Prohibido iniciar con `%` (`like '%Texto'`), ya que anula la capacidad del motor de usar Index Seek provocando escaneos completos (Table Scan). El comodín `%` debe ir al final (`like 'Texto%'`).
4. **Índices y Cobertura (Key Lookups):** Se sugiere fuertemente el uso de la cláusula `include` en índices no agrupados (`nonclustered`) cubriendo los campos requeridos en el `select`, evitando saltos (Key Lookups) a la tabla base.
5. **Sybase (Reglas Especiales):** Forzar explícitamente los índices en sentencias `select` y `update...from` usando sintaxis heredada (ej. `from Tb_Ejemplo Cl (index Idx_Nombre)`). Aplicar `lock datarows/datapages` al crear tablas.
