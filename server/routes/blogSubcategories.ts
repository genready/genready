import { Router } from 'express';
import { storage } from '../storage';
import {
  insertBlogSubcategorySchema,
  updateBlogSubcategorySchema,
} from '@shared/schemas/articles';
import { authenticateToken, requireCmsAccess } from '../auth';
import { z } from 'zod';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(value: string): boolean {
  return UUID_REGEX.test(value);
}

const router = Router();

// Public: list all blog subcategories (blog list filter + admin dropdown read this)
router.get('/api/blog-subcategories', async (_req, res) => {
  try {
    const subcategories = await storage.getBlogSubcategories();
    res.json({ subcategories });
  } catch (error) {
    console.error('Error fetching blog subcategories:', error);
    res.status(500).json({ message: 'Failed to fetch blog subcategories' });
  }
});

// Create a blog subcategory (admin/editor)
router.post(
  '/api/cms/blog-subcategories',
  authenticateToken as any,
  requireCmsAccess as any,
  async (req, res) => {
    try {
      const data = insertBlogSubcategorySchema.parse(req.body);

      const existing = await storage.getBlogSubcategoryBySlug(data.slug);
      if (existing) {
        return res.status(409).json({ message: 'A subcategory with that slug already exists' });
      }

      const subcategory = await storage.createBlogSubcategory(data);
      res.status(201).json({ message: 'Subcategory created', subcategory });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid subcategory data', errors: error.errors });
      }
      console.error('Error creating blog subcategory:', error);
      res.status(500).json({ message: 'Failed to create subcategory' });
    }
  },
);

// Update a blog subcategory (admin/editor)
router.patch(
  '/api/cms/blog-subcategories/:id',
  authenticateToken as any,
  requireCmsAccess as any,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!isValidUUID(id)) {
        return res.status(400).json({ message: 'Invalid subcategory ID format' });
      }

      const updates = updateBlogSubcategorySchema.parse(req.body);

      // If the slug is changing, make sure it does not collide with another row.
      if (updates.slug) {
        const existing = await storage.getBlogSubcategoryBySlug(updates.slug);
        if (existing && existing.id !== id) {
          return res.status(409).json({ message: 'A subcategory with that slug already exists' });
        }
      }

      const subcategory = await storage.updateBlogSubcategory(id, updates);
      if (!subcategory) {
        return res.status(404).json({ message: 'Subcategory not found' });
      }

      res.json({ message: 'Subcategory updated', subcategory });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid subcategory data', errors: error.errors });
      }
      console.error('Error updating blog subcategory:', error);
      res.status(500).json({ message: 'Failed to update subcategory' });
    }
  },
);

// Delete a blog subcategory (admin/editor). Articles keep existing but are un-tagged.
router.delete(
  '/api/cms/blog-subcategories/:id',
  authenticateToken as any,
  requireCmsAccess as any,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!isValidUUID(id)) {
        return res.status(400).json({ message: 'Invalid subcategory ID format' });
      }

      const existing = await storage.getBlogSubcategory(id);
      if (!existing) {
        return res.status(404).json({ message: 'Subcategory not found' });
      }

      await storage.deleteBlogSubcategory(id);
      res.json({ message: 'Subcategory deleted' });
    } catch (error) {
      console.error('Error deleting blog subcategory:', error);
      res.status(500).json({ message: 'Failed to delete subcategory' });
    }
  },
);

export default router;
