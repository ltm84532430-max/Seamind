import { memo } from 'react';
import {
  Scene3DWorld,
  type Scene3DWorldProps,
} from './scenes/core/Scene3DWorld';
import { rio } from './scenes/rio/adapter';

export type SeamindRio3DWorldProps = Scene3DWorldProps;

export const SeamindRio3DWorld = memo(function SeamindRio3DWorld(
  props: SeamindRio3DWorldProps,
) {
  return <Scene3DWorld {...props} world={rio} />;
});
