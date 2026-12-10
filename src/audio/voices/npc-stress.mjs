export const STRESS_MARK = '\u0301';

export const ukrainianLines = {
    morning: 'До́брого ра́нку!', hello: 'Приві́т!', hi: 'Віта́ю!', evening: 'До́брий ве́чір!',
    done: 'Гото́во!', ready: 'Ось і все́!', finished: 'Вже гото́во!', accept: 'До́бре!',
    okay: 'Гара́зд!', follow: 'Я за тобо́ю!', wait: 'Я тут зачека́ю.', thanks: 'Дя́кую!',
};

export function stripStress(text) {
    return text.replaceAll(STRESS_MARK, '');
}

export function stressVowels(word, language) {
    if (language === 'uk') return [...word.matchAll(/[аеєиіїоуюя]/giu)].map(match => match.index);
    if (language === 'ru') return [...word.matchAll(/[аеёиоуыэюя]/giu)].map(match => match.index);
    if (word.toLowerCase() === 'evening') return [0, 4]; // The second "e" is silent.
    return [...word.matchAll(/[aeiou]+/gi)].map(match => match.index);
}
