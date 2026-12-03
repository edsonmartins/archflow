package br.com.archflow.api.admin;

import br.com.archflow.api.admin.dto.GlobalConfigDto.ToggleModelRequest;
import br.com.archflow.api.admin.impl.GlobalConfigControllerImpl;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("Configuração global: não desligar o modelo padrão nem o último (decisão QA8, 02/12)")
class ModeloPadraoNaoDesligaTest {

    @Test
    void padraoEUltimoNaoDesligam() {
        GlobalConfigControllerImpl c = new GlobalConfigControllerImpl("openrouter", "m-padrao, m-a");
        c.setPlatformDefaultModel("m-padrao");

        assertThatThrownBy(() -> c.toggleModel("m-padrao", new ToggleModelRequest(false)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("MODEL_IS_DEFAULT");

        c.setPlatformDefaultModel(null);
        c.toggleModel("m-padrao", new ToggleModelRequest(false));
        assertThatThrownBy(() -> c.toggleModel("m-a", new ToggleModelRequest(false)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("LAST_ACTIVE_MODEL");

        c.toggleModel("m-padrao", new ToggleModelRequest(true));
        c.toggleModel("m-a", new ToggleModelRequest(false));
        assertThat(c.activeModels()).extracting(m -> m.id()).containsExactly("m-padrao");
    }
}
