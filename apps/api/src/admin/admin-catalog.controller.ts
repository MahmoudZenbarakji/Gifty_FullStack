import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@gifty/config';
import {
  createAdminMerchantSchema,
  createAdminProductSchema,
  createCatalogCategorySchema,
  updateAdminMerchantSchema,
  updateAdminProductSchema,
  updateCatalogCategorySchema,
  type CreateAdminMerchantBody,
  type CreateAdminProductBody,
  type CreateCatalogCategoryBody,
  type UpdateAdminMerchantBody,
  type UpdateAdminProductBody,
  type UpdateCatalogCategoryBody,
} from '@gifty/contracts';
import { AdminIpAllowlistGuard } from '../auth/admin-ip-allowlist.guard';
import {
  CurrentActor,
  RequirePermissions,
  RequireRealm,
  RequireTotp,
  type AuthenticatedRequest,
} from '../auth/auth.decorators';
import { RealmAuthGuard } from '../auth/realm-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { readRequestMeta } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod.pipe';
import { AdminCatalogService } from './admin-catalog.service';

@ApiTags('admin')
@Controller('admin')
@UseGuards(AdminIpAllowlistGuard, RealmAuthGuard, RolesGuard)
@RequireRealm('company_admin')
@RequireTotp()
export class AdminCatalogController {
  constructor(private readonly catalog: AdminCatalogService) {}

  @Get('categories')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'List catalog categories (admin-editable storefront filters)' })
  listCategories() {
    return this.catalog.listCategories();
  }

  @Post('categories')
  @HttpCode(201)
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Create a catalog category (AR/EN labels)' })
  createCategory(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(createCatalogCategorySchema)) body: CreateCatalogCategoryBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.catalog.createCategory(actor, body, readRequestMeta(request));
  }

  @Patch('categories/:id')
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Update a catalog category' })
  updateCategory(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateCatalogCategorySchema)) body: UpdateCatalogCategoryBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.catalog.updateCategory(actor, id, body, readRequestMeta(request));
  }

  @Get('merchants')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'List merchants for catalog management' })
  listMerchants() {
    return this.catalog.listMerchants();
  }

  @Get('merchants/:id')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Merchant detail with branches and products' })
  getMerchant(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.getMerchant(id);
  }

  @Post('merchants')
  @HttpCode(201)
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Create a merchant (optional first branch)' })
  createMerchant(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(createAdminMerchantSchema)) body: CreateAdminMerchantBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.catalog.createMerchant(actor, body, readRequestMeta(request));
  }

  @Patch('merchants/:id')
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Update merchant catalog fields' })
  updateMerchant(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateAdminMerchantSchema)) body: UpdateAdminMerchantBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.catalog.updateMerchant(actor, id, body, readRequestMeta(request));
  }

  @Post('merchants/:id/products')
  @HttpCode(201)
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Create a gift-card product under a merchant' })
  createProduct(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(createAdminProductSchema)) body: CreateAdminProductBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.catalog.createProduct(actor, id, body, readRequestMeta(request));
  }

  @Patch('products/:id')
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Update a gift-card product (amounts, status, copy)' })
  updateProduct(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateAdminProductSchema)) body: UpdateAdminProductBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.catalog.updateProduct(actor, id, body, readRequestMeta(request));
  }
}
