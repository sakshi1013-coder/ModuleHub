import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { searchItems } from './searchAlgorithm.js';

describe('searchItems', () => {
    it('returns zero results for unrelated query even when packages were updated recently', () => {
        const recentDate = new Date().toISOString();
        const packages = [
            {
                _id: '1',
                name: '@like/iu-kit',
                description: 'UI component kit',
                updatedAt: recentDate,
            },
        ];

        const results = searchItems(packages, 'zzzzqqqq9999');
        assert.equal(results.length, 0);
    });

    it('still applies recency boost to rank recently updated matching packages higher', () => {
        const now = Date.now();
        const recentDate = new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString(); // 1 day ago (+5)
        const olderDate = new Date(now - 60 * 24 * 60 * 60 * 1000).toISOString(); // 60 days ago (+0)

        const olderPkg = {
            _id: 'old',
            name: '@like/iu-kit',
            description: 'UI kit',
            updatedAt: olderDate,
        };
        const recentPkg = {
            _id: 'new',
            name: '@like/iu-kit',
            description: 'UI kit',
            updatedAt: recentDate,
        };

        // Place older package first to confirm recency boost promotes recentPkg
        const results = searchItems([olderPkg, recentPkg], '@like/iu-kit');
        assert.equal(results.length, 2);
        assert.equal(results[0]._id, 'new');
        assert.equal(results[1]._id, 'old');
    });
});
