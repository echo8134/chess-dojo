import { useAuth } from '@/auth/Auth';
import { DefaultUnderboardTab } from '@/board/pgn/boardTools/underboard/underboardTabs';
import PgnBoard from '@/board/pgn/PgnBoard';
import { Box } from '@mui/material';
import { getModuleExportControls } from './courseUtils';
import { ModuleProps } from './Module';

const PgnViewerModule: React.FC<ModuleProps> = ({ module, course }) => {
    const { user } = useAuth();
    if (!module.pgns || module.pgns.length < 1) {
        return null;
    }

    return (
        <Box sx={{ py: 4 }}>
            <PgnBoard
                key={module.pgns[0]}
                pgn={module.pgns[0]}
                showPlayerHeaders={false}
                startOrientation={module.boardOrientation}
                underboardTabs={[
                    DefaultUnderboardTab.Explorer,
                    DefaultUnderboardTab.Share,
                    DefaultUnderboardTab.Settings,
                ]}
                disableNullMoves={false}
                {...getModuleExportControls(user, course)}
                initialUnderboardTab={DefaultUnderboardTab.Explorer}
            />
        </Box>
    );
};

export default PgnViewerModule;
