import type { Scenario } from '../types';
import { b01, b02, b03, b04, b05, b06, b07, b08, b09 } from './b01-billing';
import { loopProperty } from './loopProperty';
import { smoke } from './s00-smoke';
import { s01, s02, s03, s04, s15, s21, s22, s23, s24, s27, s28 } from './s01-answers';
import { s05, s06, s07, s19, s20, s25, s26, s30, s31, s32, s37 } from './s05-feedback';
import { s08, s09, s10, s11, s12, s29, s36 } from './s08-loop';
import { s13, s14, s16, s17, s18 } from './s13-safety';
import { s33, s34, s35 } from './s33-memory';
import { s40, s41, s42, s43, s44, s45, s46 } from './s40-quality';
import { s50, s51, s52, s53, s54, s55 } from './s50-communities';
import { s60, sl09, t10 } from './s60-teamchat';
import { s70 } from './s70-analytics';
import { s71 } from './s71-setup';
import { t01, t02, t03, t04, t05, t06, t07, t08, t09 } from './t01-telegram';
import { sl01, sl02, sl03, sl04, sl05, sl06, sl07, sl08 } from './sl01-slack';

export const scenarios: Scenario[] = [smoke, s01, s02, s03, s04, s05, s06, s07, s08, s09, s10, s11, s12, s13, s14, s15, s16, s17, s18, s19, s20, s21, s22, s23, s24, s25, s26, s27, s28, s29, s30, s31, s32, s33, s34, s35, s36, s37, s40, s41, s42, s43, s44, s45, s46, s50, s51, s52, s53, s54, s55, s60, s70, s71, loopProperty, t01, t02, t03, t04, t05, t06, t07, t08, t09, t10, sl01, sl02, sl03, sl04, sl05, sl06, sl07, sl08, sl09, b01, b02, b03, b04, b05, b06, b07, b08, b09];
