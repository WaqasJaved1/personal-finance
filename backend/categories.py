from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Response
from pydantic import BaseModel, ConfigDict, StringConstraints

import category_rules


router = APIRouter(prefix="/categories")
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class CategoryBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name


class KeywordBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    keyword: Name


@router.get("")
async def list_categories(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return await category_rules.list_categories()


@router.post("", status_code=201)
async def create_category(body: CategoryBody, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return await category_rules.create_category(body.name)


@router.patch("/{category_id}")
async def rename_category(category_id: UUID, body: CategoryBody, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return await category_rules.rename_category(category_id, body.name)


@router.delete("/{category_id}", status_code=204)
async def delete_category(category_id: UUID):
    await category_rules.delete_category(category_id)
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.post("/{category_id}/keywords", status_code=201)
async def create_keyword(category_id: UUID, body: KeywordBody, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return await category_rules.create_keyword(category_id, body.keyword)


@router.patch("/{category_id}/keywords/{keyword_id}")
async def update_keyword(
    category_id: UUID, keyword_id: UUID, body: KeywordBody, response: Response
):
    response.headers["Cache-Control"] = "no-store"
    return await category_rules.update_keyword(category_id, keyword_id, body.keyword)


@router.delete("/{category_id}/keywords/{keyword_id}", status_code=204)
async def delete_keyword(category_id: UUID, keyword_id: UUID):
    await category_rules.delete_keyword(category_id, keyword_id)
    return Response(status_code=204, headers={"Cache-Control": "no-store"})
