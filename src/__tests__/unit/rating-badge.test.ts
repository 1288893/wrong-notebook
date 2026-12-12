// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { difficultyFromStars, stageFromGradeSemester } from '@/components/rating-badge';

describe('评级徽标换算', () => {
    it('年级学期能推出学段', () => {
        expect(stageFromGradeSemester('三年级上')).toBe('primary');
        expect(stageFromGradeSemester('初二下')).toBe('juniorHigh');
        expect(stageFromGradeSemester('高一上')).toBe('seniorHigh');
        expect(stageFromGradeSemester('大二上')).toBe('university');
        expect(stageFromGradeSemester(null)).toBeNull();
        expect(stageFromGradeSemester('不存在的年级')).toBeNull();
    });

    it('星级换算成四档难度', () => {
        expect(difficultyFromStars(1)).toBe('easy');
        expect(difficultyFromStars(2)).toBe('easy');
        expect(difficultyFromStars(3)).toBe('medium');
        expect(difficultyFromStars(4)).toBe('hard');
        expect(difficultyFromStars(5)).toBe('harder');
        expect(difficultyFromStars(null)).toBeNull();
    });
});
