#   Copyright 2026 UCP Authors
#
#   Licensed under the Apache License, Version 2.0 (the "License");
#   you may not use this file except in compliance with the License.
#   You may obtain a copy of the License at
#
#       http://www.apache.org/licenses/LICENSE-2.0
#
#   Unless required by applicable law or agreed to in writing, software
#   distributed under the License is distributed on an "AS IS" BASIS,
#   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
#   See the License for the specific language governing permissions and
#   limitations under the License.

"""Catalog routes for the UCP sample REST server."""

from typing import Annotated, Any

import db
import dependencies
from fastapi import APIRouter
from fastapi import Body
from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter()


def _build_catalog_metadata() -> dict[str, Any]:
  """Return minimal UCP metadata for catalog responses."""
  return {
    "version": "2026-01-23",
    "capabilities": {
      "dev.ucp.shopping.catalog.search": [
        {"version": "2026-01-23", "name": "dev.ucp.shopping.catalog.search"}
      ],
      "dev.ucp.shopping.catalog.lookup": [
        {"version": "2026-01-23", "name": "dev.ucp.shopping.catalog.lookup"}
      ],
    },
  }


async def _search_products(
  products_session: AsyncSession, query: str | None = None
) -> list[db.Product]:
  """Search products by title or ID."""
  statement = select(db.Product)
  result = await products_session.execute(statement)
  products = list(result.scalars().all())

  if not query:
    return products

  tokens = [token.strip().lower() for token in query.split() if token.strip()]
  if not tokens:
    return products

  return [
    product
    for product in products
    if all(
      token in f"{product.id} {product.title}".lower() for token in tokens
    )
  ]


async def _to_catalog_product(
  products_session: AsyncSession,
  transactions_session: AsyncSession,
  product: db.Product,
) -> dict[str, Any]:
  """Convert a DB product into a minimal catalog product payload."""
  quantity = await db.get_inventory(transactions_session, product.id) or 0

  return {
    "id": product.id,
    "title": product.title,
    "brand": "Flower Shop",
    "description": {
      "plain": product.title,
    },
    "availability": "https://schema.org/InStock"
    if quantity > 0
    else "https://schema.org/OutOfStock",
    "media": (
      [{"url": product.image_url, "type": "image"}] if product.image_url else []
    ),
    "price": {
      "amount": product.price,
      "currency_code": "USD",
    },
  }


@router.post("/catalog/search", summary="Search catalog")
async def search_catalog(
  body: Annotated[dict[str, Any], Body(...)],
  common_headers: Annotated[
    dependencies.CommonHeaders, Depends(dependencies.common_headers)
  ],
  products_session: Annotated[AsyncSession, Depends(dependencies.get_products_db)],
  transactions_session: Annotated[
    AsyncSession, Depends(dependencies.get_transactions_db)
  ],
) -> dict[str, Any]:
  """Search products for the provided query."""
  del common_headers
  products = await _search_products(products_session, body.get("query"))
  return {
    "ucp": _build_catalog_metadata(),
    "products": [
      await _to_catalog_product(products_session, transactions_session, product)
      for product in products
    ],
  }


@router.post("/catalog/lookup", summary="Lookup catalog products")
async def lookup_catalog(
  body: Annotated[dict[str, Any], Body(...)],
  common_headers: Annotated[
    dependencies.CommonHeaders, Depends(dependencies.common_headers)
  ],
  products_session: Annotated[AsyncSession, Depends(dependencies.get_products_db)],
  transactions_session: Annotated[
    AsyncSession, Depends(dependencies.get_transactions_db)
  ],
) -> dict[str, Any]:
  """Lookup products by ID list."""
  del common_headers
  ids = body.get("ids") or body.get("product_ids") or []
  products: list[dict[str, Any]] = []
  for product_id in ids:
    product = await db.get_product(products_session, product_id)
    if product:
      products.append(
        await _to_catalog_product(products_session, transactions_session, product)
      )

  return {
    "ucp": _build_catalog_metadata(),
    "products": products,
  }


@router.post("/catalog/product", summary="Get single catalog product")
async def get_product(
  body: Annotated[dict[str, Any], Body(...)],
  common_headers: Annotated[
    dependencies.CommonHeaders, Depends(dependencies.common_headers)
  ],
  products_session: Annotated[AsyncSession, Depends(dependencies.get_products_db)],
  transactions_session: Annotated[
    AsyncSession, Depends(dependencies.get_transactions_db)
  ],
) -> dict[str, Any]:
  """Get a single product by ID."""
  del common_headers
  product_id = body.get("id") or body.get("product_id")
  product = await db.get_product(products_session, product_id)
  if not product:
    return {
      "ucp": _build_catalog_metadata(),
      "products": [],
    }

  return {
    "ucp": _build_catalog_metadata(),
    "product": await _to_catalog_product(
      products_session, transactions_session, product
    ),
  }
