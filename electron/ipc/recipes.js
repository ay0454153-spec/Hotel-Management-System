// electron/ipc/recipes.js — recipe/BOM management + isolated consumption.
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { RecipeService } = require('../../services/stock/RecipeService');
const { deniedFor } = require('../utils/guard');

function registerRecipeHandlers() {
  ipcMain.handle('recipes:getForMenuItem', (_, menuItemId) => {
    const db = getDb();
    try {
      return new RecipeService(db).getRecipeForMenuItem(menuItemId) || { has_recipe: false };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:upsert', (_, menuItemId, data) => {
    const deny = deniedFor('recipes:upsert');
    if (deny) return deny;
    const db = getDb();
    try {
      const recipe = new RecipeService(db).upsertRecipe(menuItemId, data || {});
      saveDb();
      return { success: true, recipe };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:setExempt', (_, menuItemId, exempt) => {
    const deny = deniedFor('recipes:setExempt');
    if (deny) return deny;
    const db = getDb();
    try {
      const r = new RecipeService(db).setRecipeExempt(menuItemId, !!exempt);
      saveDb();
      return r;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:delete', (_, recipeId) => {
    const deny = deniedFor('recipes:delete');
    if (deny) return deny;
    const db = getDb();
    try {
      const r = new RecipeService(db).deleteRecipe(recipeId);
      saveDb();
      return r;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:theoretical', (_, menuItemId, servings) => {
    const deny = deniedFor('recipes:theoretical');
    if (deny) return deny;
    const db = getDb();
    try {
      return new RecipeService(db).theoreticalConsumption(menuItemId, servings || 1);
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:availability', (_, menuItemId, servings) => {
    const db = getDb();
    try {
      return new RecipeService(db).checkAvailability(menuItemId, servings || 1);
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:preparable', (_, menuItemId) => {
    const db = getDb();
    try {
      return { preparable: new RecipeService(db).preparableQuantity(menuItemId) };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:listAll', (_, scope) => {
    const deny = deniedFor('recipes:listAll');
    if (deny) return deny;
    const db = getDb();
    try {
      return { success: true, items: new RecipeService(db).listAll(scope) };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:cost', (_, menuItemId) => {
    const deny = deniedFor('recipes:cost');
    if (deny) return deny;
    const db = getDb();
    try {
      return new RecipeService(db).recipeCost(menuItemId) || { cost: 0, incomplete: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Isolated consumption trigger — NOT wired to KOT. Called explicitly
  // (e.g. from billing when the client enables recipe deduction).
  ipcMain.handle('recipes:consume', (_, menuItemId, servings, opts) => {
    const deny = deniedFor('recipes:consume');
    if (deny) return deny;
    const db = getDb();
    try {
      const r = new RecipeService(db).consumeForMenuItem(menuItemId, servings || 1, opts || {});
      saveDb();
      return r;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerRecipeHandlers };
